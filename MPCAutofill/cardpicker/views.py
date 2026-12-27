import itertools
import json
from collections import defaultdict
from random import sample
from typing import Any, Callable, TypeVar, Union, cast
from uuid import UUID

import pycountry
from pydantic import ValidationError

from django.conf import settings
from django.contrib.postgres.aggregates import ArrayAgg
from django.contrib.postgres.fields import array
from django.db import DatabaseError
from django.db.models import Count
from django.db.models.functions import Collate
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt

from cardpicker.constants import (
    CANONICAL_CARD_SEARCH_MAX_PAGE_SIZE,
    CARDS_PAGE_SIZE,
    DEFAULT_LANGUAGE,
    EDITOR_SEARCH_MAX_QUERIES,
    EXPLORE_SEARCH_MAX_PAGE_SIZE,
)
from cardpicker.integrations.integrations import get_configured_game_integration
from cardpicker.models import (
    Card,
    CardTypes,
    DFCPair,
    DownloadCount,
    Source,
    Tag,
    summarise_contributions,
)
from cardpicker.schema_types import (
    CanonicalCardSearchRequest,
    CardbacksRequest,
    CardbacksResponse,
    CardsRequest,
    CardsResponse,
    ContributionsResponse,
    DFCPairsResponse,
    DownloadCountsRequest,
    EditorSearchRequest,
    EditorSearchResponse,
    ErrorResponse,
    ExploreSearchRequest,
    ExploreSearchResponse,
    GameIntegration,
    ImportSite,
    ImportSiteDecklistRequest,
    ImportSiteDecklistResponse,
    ImportSitesResponse,
    Info,
    InfoResponse,
    Language,
    LanguagesResponse,
    NewCardsFirstPage,
    NewCardsFirstPagesResponse,
    NewCardsPageResponse,
    OldEditorSearchRequest,
    OldEditorSearchResponse,
    SampleCardsResponse,
    SearchEngineHealthResponse,
    SortBy,
    SourcesResponse,
    TagsResponse,
)
from cardpicker.schema_types import Cards as SampleCards
from cardpicker.search.canonical import search_canonical_cards
from cardpicker.search.search_functions import (
    get_new_cards_paginator,
    get_search,
    retrieve_card_identifiers,
    retrieve_cardback_identifiers,
)
from cardpicker.tags import Tags

F = TypeVar("F", bound=Callable[..., Any])


class BadRequestException(Exception):
    pass


class ErrorWrappers:
    """
    View function decorators which gracefully handle exceptions and allow the exception message to be displayed
    to the user.
    """

    @staticmethod
    def to_json(func: F) -> F:
        def wrapper(*args: Any, **kwargs: Any) -> Union[F, HttpResponse]:
            try:
                return func(*args, **kwargs)
            except ValidationError as e:
                # send pydantic validation errors to client
                error = ErrorResponse(
                    name="Schema error/s",
                    message="See `errors` field for detailed breakdown.",
                    errors=[dict(item) for item in e.errors()],
                )
                return JsonResponse(error.model_dump(), status=400)
            except BadRequestException as bad_request_exception:
                error = ErrorResponse(name="Bad request", message=bad_request_exception.args[0])
                return JsonResponse(error.model_dump(), status=400)
            except Exception as e:
                # sentry_sdk.capture_exception(e)
                error = ErrorResponse(name=f"Unhandled {e.__class__.__name__}", message=str(e.args[0]))
                return JsonResponse(error.model_dump(), status=500)

        return cast(F, wrapper)


@csrf_exempt
@ErrorWrappers.to_json
def post_editor_search(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    editor_search_request = EditorSearchRequest.model_validate(json.loads(request.body))

    if len(editor_search_request.queries) > EDITOR_SEARCH_MAX_QUERIES:
        raise BadRequestException(
            f"Invalid query count {len(editor_search_request.queries)}. "
            f"Must be less than or equal to {EDITOR_SEARCH_MAX_QUERIES}."
        )

    results: dict[str, list[str]] = {}
    for hash_key, search_query in editor_search_request.queries.items():
        if search_query.query is not None and hash_key not in results.keys():
            hits = retrieve_card_identifiers(
                search_settings=editor_search_request.searchSettings,
                query=search_query.query,
                card_type=search_query.cardType,
                expansion_code=search_query.expansionCode,
                collector_number=search_query.collectorNumber,
            )
            results[hash_key] = hits
    return JsonResponse(EditorSearchResponse(results=results).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def old_post_editor_search(request: HttpRequest) -> HttpResponse:
    # TODO: This endpoint is only kept for backwards compatibility
    # in case unofficial third-party clients depend on it.
    # It is not covered by automated tests and is subject to removal in the future.
    """
    Return the first page of search results for a given list of queries.
    Each query should be of the form {card name, card type}.
    This function should also accept a set of search settings in a standard format.
    Return a dictionary of search results of the following form:
    {(card name, card type): {"num_hits": num_hits, "hits": [list of Card identifiers]}
    and it's assumed that `hits` starts from the first hit.
    """

    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    editor_search_request = OldEditorSearchRequest.model_validate(json.loads(request.body))

    if len(editor_search_request.queries) > EDITOR_SEARCH_MAX_QUERIES:
        raise BadRequestException(
            f"Invalid query count {len(editor_search_request.queries)}. "
            f"Must be less than or equal to {EDITOR_SEARCH_MAX_QUERIES}."
        )

    results: dict[str, dict[str, list[str]]] = defaultdict(dict)
    for query, card_type in sorted({(item.query, item.cardType) for item in editor_search_request.queries}):
        if query is not None and results[query].get(card_type.value, None) is None:
            hits = retrieve_card_identifiers(
                query=query, card_type=card_type, search_settings=editor_search_request.searchSettings
            )
            results[query][card_type.value] = hits
    return JsonResponse(OldEditorSearchResponse(results=results).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def post_canonical_card_search(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    try:
        payload = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise BadRequestException("Invalid JSON.") from e
    search = CanonicalCardSearchRequest.model_validate(payload)
    if payload.keys() - CanonicalCardSearchRequest.model_fields.keys():
        raise BadRequestException("Unexpected canonical search field.")
    if any(len(row) != 2 for row in search.searchSettings.sourceSettings.sources):
        raise BadRequestException("Expected source ID and enabled flag for each source.")
    if search.pageStart < 0 or not 0 < search.pageSize <= CANONICAL_CARD_SEARCH_MAX_PAGE_SIZE:
        raise BadRequestException("Invalid page start or page size.")
    oracle_id = None
    if "canonicalId" in search.model_fields_set:
        if search.query is not None:
            raise BadRequestException("Provide either a query or a canonicalId.")
        try:
            oracle_id = UUID(search.canonicalId or "")
        except ValueError as e:
            raise BadRequestException("Expected an Oracle UUID for canonicalId.") from e
    elif "query" not in search.model_fields_set:
        raise BadRequestException("Provide a query or canonicalId.")

    result = search_canonical_cards(search, oracle_id)
    return JsonResponse(result.model_dump(exclude_none=True))


@csrf_exempt
@ErrorWrappers.to_json
def post_explore_search(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    explore_search_request = ExploreSearchRequest.model_validate(json.loads(request.body))
    if explore_search_request.pageStart < 0:
        raise BadRequestException(f"Invalid page start {explore_search_request.pageStart}. Must be greater than zero.")
    if not (0 < explore_search_request.pageSize <= EXPLORE_SEARCH_MAX_PAGE_SIZE):
        raise BadRequestException(
            f"Invalid page size {explore_search_request.pageSize}. Must be less than or equal to {EXPLORE_SEARCH_MAX_PAGE_SIZE}."
        )

    name = Collate("searchq", "C")
    sort_by = explore_search_request.sortBy
    sort = {
        SortBy.nameAscending: [name.asc(), "pk"],
        SortBy.nameDescending: [name.desc(), "-pk"],
        SortBy.dateCreatedAscending: ["date_created", name.asc(), "pk"],
        SortBy.dateCreatedDescending: ["-date_created", name.asc(), "-pk"],
        SortBy.dateModifiedAscending: ["date_modified", name.asc(), "pk"],
        SortBy.dateModifiedDescending: ["-date_modified", name.asc(), "-pk"],
        SortBy.popularityTodayDescending: ["-downloads_today", name.asc(), "pk"],
        SortBy.popularityWeekDescending: ["-downloads_this_week", name.asc(), "pk"],
        SortBy.popularityMonthDescending: ["-downloads_this_month", name.asc(), "pk"],
        SortBy.popularityAllTimeDescending: ["-total_downloads", name.asc(), "pk"],
    }[sort_by]
    sort_by_popularity = sort_by.startswith("popularity")
    matches = get_search(
        search_settings=explore_search_request.searchSettings,
        query=explore_search_request.query,
        card_types=explore_search_request.cardTypes,
        expansion_code=explore_search_request.expansionCode,
        collector_number=explore_search_request.collectorNumber,
        card_identifiers=explore_search_request.cardIdentifiers,
    )
    start = explore_search_request.pageStart
    end = start + explore_search_request.pageSize
    # PostgreSQL array subscripts are signed 32-bit integers.
    if explore_search_request.query and not sort_by_popularity and end < 2**31:
        # An ordered LIMIT can scan the entire date index when matches cluster at the other end.
        result = matches.aggregate(
            count=Count("*"),
            page=array.SliceTransform(start + 1, end, ArrayAgg("pk", ordering=sort)),  # ty: ignore[missing-attribute]
        )
        count = result["count"]
        page_ids = result["page"] or []
    else:
        count = matches.count()
        if sort_by_popularity:
            matches = matches.with_download_counts()
        page_ids = list(matches.order_by(*sort).values_list("pk", flat=True)[start:end]) if start < count else []

    by_id = Card.objects.for_serialisation().in_bulk(page_ids)
    cards = [by_id[pk].serialise() for pk in page_ids if pk in by_id]
    return JsonResponse(ExploreSearchResponse(cards=cards, count=count).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def post_cards(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    cards_request = CardsRequest.model_validate(json.loads(request.body))
    if len(cards_request.cardIdentifiers) > CARDS_PAGE_SIZE:
        raise BadRequestException(
            f"Invalid card count {len(cards_request.cardIdentifiers)}. "
            f"Must be less than or equal to {CARDS_PAGE_SIZE}."
        )

    results = {
        card.identifier: card.serialise()
        for card in Card.objects.for_serialisation().filter(identifier__in=cards_request.cardIdentifiers)
    }
    return JsonResponse(CardsResponse(results=results).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_sources(request: HttpRequest) -> HttpResponse:
    """
    Return a list of sources.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    results = {str(source.pk): source.serialise() for source in Source.objects.order_by("ordinal", "pk")}
    return JsonResponse(SourcesResponse(results=results, defaultExcludedTags=Tag.default_excluded_tags()).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_dfc_pairs(request: HttpRequest) -> HttpResponse:
    """
    Return a list of double-faced cards. The unedited names are returned and the frontend is expected to sanitise them.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    dfc_pairs = {x.front: x.back for x in DFCPair.objects.all()}
    return JsonResponse(DFCPairsResponse(dfcPairs=dfc_pairs).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_languages(request: HttpRequest) -> HttpResponse:
    """
    Return the list of all unique languages among cards in the database.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")
    return JsonResponse(
        LanguagesResponse(
            languages=sorted(
                [
                    Language(name=language.name, code=row[0].upper())
                    for row in Card.objects.order_by().values_list("language").distinct()
                    if (language := pycountry.languages.get(alpha_2=row[0])) is not None
                ],
                # sort like this so DEFAULT_LANGUAGE is first, then the rest of the languages are in alphabetical order
                key=lambda language: "-" if language.code == DEFAULT_LANGUAGE.alpha_2 else language.name,
            )
        ).model_dump()
    )


@csrf_exempt
@ErrorWrappers.to_json
def get_tags(request: HttpRequest) -> HttpResponse:
    """
    Return a list of all tags that cards can be tagged with.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")
    roots = []
    children_by_parent: dict[int, list[Tag]] = defaultdict(list)
    for tag in sorted(Tags.get_tags().values(), key=lambda tag: tag.name):
        if tag.parent_id is None:
            roots.append(tag)
        else:
            children_by_parent[tag.parent_id].append(tag)

    return JsonResponse(TagsResponse(tags=[tag.serialise(children_by_parent) for tag in roots]).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def post_cardbacks(request: HttpRequest) -> HttpResponse:
    """
    Return a list of cardbacks, possibly filtered by the user's search settings.
    """

    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    cardbacks_request = CardbacksRequest.model_validate(json.loads(request.body))
    cardbacks = retrieve_cardback_identifiers(search_settings=cardbacks_request.searchSettings)
    return JsonResponse(CardbacksResponse(cardbacks=cardbacks).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_import_sites(request: HttpRequest) -> HttpResponse:
    """
    Return a list of import sites.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    game_integration = get_configured_game_integration()
    if game_integration is None:
        return JsonResponse(ImportSitesResponse(importSites=[]).model_dump())

    import_sites = [
        ImportSite(name=site.__name__, url=f"https://{site.get_host_names()[0]}")
        for site in game_integration.get_import_sites()
    ]
    return JsonResponse(ImportSitesResponse(importSites=import_sites).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def post_import_site_decklist(request: HttpRequest) -> HttpResponse:
    """
    Read the specified import site URL and process & return the associated decklist.
    """

    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    game_integration = get_configured_game_integration()
    if game_integration is None:
        raise BadRequestException("No game integration is configured on this server.")

    import_site_decklist_request = ImportSiteDecklistRequest.model_validate(json.loads(request.body))
    try:
        decklist = game_integration.query_import_site(url=import_site_decklist_request.url)
        if decklist is None:
            raise BadRequestException("The specified decklist URL does not match any known import sites.")
        return JsonResponse(ImportSiteDecklistResponse(cards=decklist).model_dump())
    except ValueError as e:
        raise BadRequestException(str(e))


@csrf_exempt
@ErrorWrappers.to_json
def get_sample_cards(request: HttpRequest) -> HttpResponse:
    """
    Return a selection of cards you can query this database for.
    Used in the placeholder text of the Add Cards — Text component in the frontend.

    TODO: i don't know how to do this in a single query in the Django ORM :(
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    visible_cards = Card.objects.exclude(tags__overlap=Tag.default_excluded_tags())
    identifiers = {
        card_type: list(visible_cards.filter(card_type=card_type).values_list("id", flat=True)[0:5000])
        for card_type in CardTypes
    }

    # select a few of those identifiers at random
    selected_identifiers = [
        identifier
        for card_type in CardTypes
        for identifier in sample(
            identifiers[card_type], k=min(4 if card_type == CardTypes.CARD else 1, len(identifiers[card_type]))
        )
    ]

    # retrieve the full ORM objects for the selected identifiers and group by type
    cards = [
        card.serialise()
        for card in Card.objects.for_serialisation().filter(pk__in=selected_identifiers).order_by("card_type")
    ]
    cards_by_type = {
        card_type: list(grouped_cards_iterable)
        for card_type, grouped_cards_iterable in itertools.groupby(cards, key=lambda x: x.cardType)
    }

    sample_cards_response = SampleCardsResponse(
        cards=SampleCards(**({CardTypes.CARD: [], CardTypes.CARDBACK: [], CardTypes.TOKEN: []} | cards_by_type))
    )
    return JsonResponse(sample_cards_response.model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_contributions(request: HttpRequest) -> HttpResponse:
    """
    Return a summary of contributions to the database.
    Used by the Contributions page.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    sources, card_count_by_type, total_database_size = summarise_contributions()
    return JsonResponse(
        ContributionsResponse(
            sources=sources, cardCountByType=card_count_by_type, totalDatabaseSize=total_database_size
        ).model_dump()
    )


@csrf_exempt
@ErrorWrappers.to_json
def get_new_cards_first_pages(request: HttpRequest) -> HttpResponse:
    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    results: dict[str, NewCardsFirstPage] = {}
    for source in Source.objects.all():
        paginator = get_new_cards_paginator(source=source)
        if paginator.count > 0:
            results[source.key] = NewCardsFirstPage(
                source=source.serialise(),
                hits=paginator.count,
                pages=paginator.num_pages,
                cards=[card.serialise() for card in paginator.get_page(1).object_list],
            )
    return JsonResponse(NewCardsFirstPagesResponse(results=results).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def get_new_cards_page(request: HttpRequest) -> HttpResponse:
    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    source_key = request.GET.get("source")
    if not source_key:
        raise BadRequestException("Source not specified.")
    source_q = Source.objects.filter(key=source_key)

    if source_q.count() == 0:
        raise BadRequestException(f"Invalid source key {source_key} specified.")
    paginator = get_new_cards_paginator(source=source_q[0])

    page = request.GET.get("page")
    if page is None:
        raise BadRequestException("Page not specified.")
    try:
        page_int = int(page)
        if not (paginator.num_pages >= page_int > 0):
            raise BadRequestException(
                f"Invalid page {page_int} specified - must be between 1 and {paginator.num_pages} "
                f"for source {source_key}."
            )
        return JsonResponse(
            NewCardsPageResponse(cards=[card.serialise() for card in paginator.page(page).object_list]).model_dump()
        )
    except ValueError:
        raise BadRequestException("Invalid page specified.")


@csrf_exempt
@ErrorWrappers.to_json
def get_info(request: HttpRequest) -> HttpResponse:
    """
    Return a stack of metadata about the server for the frontend to display.
    It's expected that this route will be called once when the server is connected.
    """

    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    game_integration = get_configured_game_integration()
    return JsonResponse(
        InfoResponse(
            info=Info(
                name=settings.SITE_NAME,
                description=settings.DESCRIPTION,
                email=settings.TARGET_EMAIL,
                reddit=settings.REDDIT,
                discord=settings.DISCORD,
                gameIntegration=(
                    GameIntegration(
                        name=game_integration.get_game(),
                        canonicalCardSource=game_integration.get_canonical_card_source(),
                    )
                    if game_integration is not None
                    else None
                ),
            ),
        ).model_dump()
    )


@csrf_exempt
@ErrorWrappers.to_json
def get_search_engine_health(request: HttpRequest) -> HttpResponse:
    if request.method != "GET":
        raise BadRequestException("Expected GET request.")

    try:
        Card.objects.exists()
        online = True
    except DatabaseError:
        online = False
    return JsonResponse(SearchEngineHealthResponse(online=online).model_dump())


@csrf_exempt
@ErrorWrappers.to_json
def post_download_counts(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        raise BadRequestException("Expected POST request.")

    body = DownloadCountsRequest.model_validate(json.loads(request.body))
    DownloadCount.record(body.cardIdentifiers)
    return JsonResponse({"status": "ok"})
