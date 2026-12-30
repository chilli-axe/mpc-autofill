from uuid import UUID

from django.contrib.postgres.aggregates import StringAgg
from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import (
    Case,
    Count,
    Exists,
    Max,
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

from cardpicker.models import EFFECTIVE_PRINTING, CanonicalCard, CanonicalCardFace, Card, FoldCardName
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

    image_order = IMAGE_SORT_FIELDS.get(request.sortBy) if request.sortBy else None
    if image_order:
        if request.sortBy in POPULARITY_SORT_FIELDS:
            matching = matching.with_download_counts()
        best_image = matching.order_by(image_order).values(image_order.lstrip("-"))[:1]
        printings = printings.alias(best_image=Subquery(best_image))

    if oracle_id is not None:
        return _printing_page(request, printings.filter(canonical_id=oracle_id), matching, image_order)
    return _name_page(request, printings, image_order)


def _name_page(
    request: CanonicalCardSearchRequest, printings: QuerySet[CanonicalCard], image_order: str | None
) -> CanonicalCardSearchResponse:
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
    order = ["-display_name" if request.sortBy == SortBy.nameDescending else "display_name", "canonical_id"]
    if image_order:
        descending = image_order.startswith("-")
        groups = groups.alias(rank=Max("best_image") if descending else Min("best_image"))
        order.insert(0, "-rank" if descending else "rank")
    elif term and not request.sortBy:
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
    matching: QuerySet[Card],
    image_order: str | None,
) -> CanonicalCardSearchResponse:
    order = ["-is_default", "expansion__code", "collector_number", "pk"]
    if image_order:
        order.insert(0, "-best_image" if image_order.startswith("-") else "best_image")
    elif request.sortBy in (SortBy.nameAscending, SortBy.nameDescending):
        prefix = "-" if request.sortBy == SortBy.nameDescending else ""
        order = [prefix + field for field in ("expansion__name", "collector_number", "pk")]
        image_order = prefix + "searchq"

    card_ids = matching.order_by(image_order or "-priority", "pk").values("pk")
    thumbnails = (
        CanonicalCardFace.objects.filter(canonical_card=OuterRef("pk"))
        .order_by("position")
        .values("small_thumbnail_url")
    )
    results = (
        printings.values("identifier", "expansion__code", "expansion__name", "collector_number")
        .annotate(total=Window(Count("*")), card_ids=ArraySubquery(card_ids), thumbnails=ArraySubquery(thumbnails))
        .order_by(*order)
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
