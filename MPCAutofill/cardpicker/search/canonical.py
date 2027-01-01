from uuid import UUID

from django.contrib.postgres.aggregates import StringAgg
from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import (
    Case,
    Count,
    Exists,
    Min,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    Value,
    When,
    Window,
)
from django.db.models.functions import Coalesce

from cardpicker.models import EFFECTIVE_PRINTING, CanonicalCard, CanonicalCardFace, Card, CardQuerySet, FoldCardName
from cardpicker.schema_types import (
    CanonicalCardName,
    CanonicalCardPrinting,
    CanonicalCardSearchRequest,
    CanonicalCardSearchResponse,
    SortBy,
)
from cardpicker.search.sanitisation import canonical_card_face_name_to_searchable
from cardpicker.search.search_functions import POPULARITY_SORT_FIELDS, get_search

IMAGE_SORT_FIELDS = {
    SortBy.nameAscending: "searchq",
    SortBy.nameDescending: "-searchq",
    SortBy.dateCreatedAscending: "date_created",
    SortBy.dateCreatedDescending: "-date_created",
    SortBy.dateModifiedAscending: "date_modified",
    SortBy.dateModifiedDescending: "-date_modified",
    **POPULARITY_SORT_FIELDS,
}


def search_canonical_cards(request: CanonicalCardSearchRequest, oracle_id: UUID | None) -> CanonicalCardSearchResponse:
    images = get_search(request.searchSettings, None, request.cardTypes, card_identifiers=request.cardIdentifiers)
    matching = images.alias(printing=EFFECTIVE_PRINTING).filter(printing=OuterRef("pk"))
    printings = CanonicalCard.objects.filter(Exists(matching), faces__position=0)

    if oracle_id is not None:
        return _printing_page(request, printings.filter(canonical_id=oracle_id), matching)
    return _name_page(request, printings)


def _name_page(request: CanonicalCardSearchRequest, printings: QuerySet[CanonicalCard]) -> CanonicalCardSearchResponse:
    term = (request.query or "").strip()
    searchable = canonical_card_face_name_to_searchable(term)
    if term and not searchable:
        return CanonicalCardSearchResponse(count=0, names=[])
    query = FoldCardName(Value(searchable))

    def face_names(field: str) -> Subquery:
        return Subquery(
            CanonicalCardFace.objects.filter(canonical_card=OuterRef("pk"))
            .order_by()
            .values("canonical_card")
            .annotate(full_name=StringAgg(field, delimiter=" // ", ordering="position"))
            .values("full_name")
        )

    printings = printings.alias(full_name=face_names("name"), full_searchq=face_names("searchq"))
    if term:
        names = CanonicalCardFace.objects.alias(folded=FoldCardName("searchq"))
        if request.searchSettings.searchTypeSettings.fuzzySearch:
            names = names.filter(folded__contains=query)
        else:
            names = names.filter(folded=query)
        printings = printings.filter(canonical_id__in=names.values("canonical_card__canonical_id"))

    groups = printings.values("canonical_id").annotate(
        display_name=Coalesce(Min("full_name", filter=Q(is_default=True)), Min("full_name")),
        printing_count=Count("pk"),
    )
    order = ["display_name", "canonical_id"]
    if term:
        groups = groups.alias(
            label=FoldCardName(Coalesce(Min("full_searchq", filter=Q(is_default=True)), Min("full_searchq")))
        ).alias(relevance=Case(When(label=query, then=0), When(label__startswith=query, then=1), default=2))
        order.insert(0, "relevance")

    start = request.pageStart
    rows = list(groups.annotate(total=Window(Count("*"))).order_by(*order)[start : start + request.pageSize])
    if not rows:
        return CanonicalCardSearchResponse(count=groups.count() if start else 0, names=[])
    return CanonicalCardSearchResponse(
        count=rows[0]["total"],
        names=[
            CanonicalCardName(
                canonicalId=str(row["canonical_id"]), name=row["display_name"], printingCount=row["printing_count"]
            )
            for row in rows
        ],
    )


def _printing_page(
    request: CanonicalCardSearchRequest,
    printings: QuerySet[CanonicalCard],
    matching: CardQuerySet,
) -> CanonicalCardSearchResponse:
    if request.sortBy in POPULARITY_SORT_FIELDS:
        matching = matching.with_download_counts()
    image_order = IMAGE_SORT_FIELDS[request.sortBy] if request.sortBy else "-priority"
    card_ids = matching.order_by(image_order, "pk").values("pk")
    thumbnails = (
        CanonicalCardFace.objects.filter(canonical_card=OuterRef("pk"))
        .order_by("position")
        .values("small_thumbnail_url")
    )
    results = (
        printings.values("identifier", "expansion__code", "expansion__name", "collector_number")
        .annotate(total=Window(Count("*")), card_ids=ArraySubquery(card_ids), thumbnails=ArraySubquery(thumbnails))
        .order_by("expansion__name", "collector_number", "pk")
    )
    start = request.pageStart
    page = list(results[start : start + request.pageSize])
    if not page:
        return CanonicalCardSearchResponse(count=printings.count() if start else 0, printings=[])
    cards = Card.objects.for_serialisation().in_bulk([pk for printing in page for pk in printing["card_ids"]])
    return CanonicalCardSearchResponse(
        count=page[0]["total"],
        printings=[
            CanonicalCardPrinting(
                identifier=str(printing["identifier"]),
                expansionCode=printing["expansion__code"],
                expansionName=printing["expansion__name"],
                collectorNumber=printing["collector_number"],
                smallThumbnailUrls=printing["thumbnails"],
                cards=[cards[pk].serialise() for pk in printing["card_ids"]],
            )
            for printing in page
        ],
    )
