import datetime as dt

import pycountry

from django.contrib.postgres.search import SearchQuery, SearchVector
from django.core.paginator import Paginator
from django.db.models import Q, Value
from django.db.models.functions import Lower
from django.utils import timezone

from cardpicker.constants import NEW_CARDS_DAYS, NEW_CARDS_PAGE_SIZE, NSFW
from cardpicker.models import (
    EFFECTIVE_PRINTING,
    CanonicalCard,
    Card,
    CardQuerySet,
    CardTypes,
    FoldCardName,
    Source,
)
from cardpicker.schema_types import CardType, SearchSettings, SortBy
from cardpicker.search.sanitisation import card_name_to_searchable

POPULARITY_SORT_FIELDS = {
    SortBy.popularityTodayDescending: "-downloads_today",
    SortBy.popularityWeekDescending: "-downloads_this_week",
    SortBy.popularityMonthDescending: "-downloads_this_month",
    SortBy.popularityAllTimeDescending: "-total_downloads",
}


def get_source_order(search_settings: SearchSettings) -> dict[int, int]:
    return {pk: i for i, (pk, _) in enumerate(search_settings.sourceSettings.sources) if isinstance(pk, int)}


def get_enabled_source_pks(search_settings: SearchSettings) -> list[int]:
    return [pk for (pk, enabled) in search_settings.sourceSettings.sources if isinstance(pk, int) and enabled is True]


def get_enabled_languages(search_settings: SearchSettings) -> list[str]:
    return [
        parsed_language.alpha_2
        for language in search_settings.filterSettings.languages
        if (parsed_language := pycountry.languages.get(alpha_2=language)) is not None
    ]


def get_scaled_maximum_size(search_settings: SearchSettings) -> int:
    return search_settings.filterSettings.maximumSize * 1_000_000


def get_search(
    search_settings: SearchSettings,
    query: str | None,
    card_types: list[CardType],
    expansion_code: str | None = None,
    collector_number: str | None = None,
    card_identifiers: list[str] | None = None,
) -> CardQuerySet:
    filters = search_settings.filterSettings
    cards = Card.objects.filter(
        source_id__in=get_enabled_source_pks(search_settings),
        dpi__range=(filters.minimumDPI, filters.maximumDPI),
        size__lte=get_scaled_maximum_size(search_settings),
    )
    if query:
        name = FoldCardName(Value(card_name_to_searchable(query)))
        if search_settings.searchTypeSettings.fuzzySearch:
            words = SearchVector(FoldCardName("searchq"), config="simple")
            cards = cards.alias(words=words).filter(words=SearchQuery(name, config="simple"))
        else:
            cards = cards.alias(folded_name=FoldCardName("searchq")).filter(folded_name=name)
    if card_types:
        cards = cards.filter(card_type__in=[card_type.value for card_type in card_types])
    if card_identifiers is not None:
        cards = cards.filter(identifier__in=card_identifiers)
    if expansion_code or collector_number:
        printings = CanonicalCard.objects.all()
        if expansion_code:
            printings = printings.filter(expansion__code__iexact=expansion_code)
        if collector_number:
            printings = printings.filter(collector_number=collector_number)
        cards = cards.alias(printing=EFFECTIVE_PRINTING).filter(printing__in=printings)
    if filters.languages:
        cards = cards.alias(language_code=Lower("language")).filter(
            language_code__in=get_enabled_languages(search_settings)
        )
    if filters.includesTags:
        cards = cards.filter(tags__overlap=filters.includesTags)
    # PostgreSQL needs the exact NSFW predicate to recognise the partial browse indexes.
    if NSFW in filters.excludesTags:
        cards = cards.exclude(tags__overlap=[NSFW])
    other_exclusions = [tag for tag in filters.excludesTags if tag != NSFW]
    if other_exclusions:
        cards = cards.exclude(tags__overlap=other_exclusions)
    return cards


def retrieve_card_identifiers(
    search_settings: SearchSettings,
    query: str,
    card_type: CardType,
    expansion_code: str | None = None,
    collector_number: str | None = None,
) -> list[str]:
    cards = get_search(search_settings, query, [card_type], expansion_code, collector_number)
    hits = cards.order_by("-priority", "pk").values_list("source_id", "identifier")
    source_order = get_source_order(search_settings)
    return [identifier for _, identifier in sorted(hits, key=lambda hit: source_order[hit[0]])]


def retrieve_cardback_identifiers(search_settings: SearchSettings) -> list[str]:
    """
    Retrieve the IDs of all cardbacks in the database, possibly filtered by search settings.
    """

    cardbacks: list[str]
    order_by = ["-priority", "source__ordinal", "source__name", "name"]
    if search_settings.searchTypeSettings.filterCardbacks:
        # afaik, `~Q(pk__in=[])` is the best way to have an always-true filter
        language_filter = (
            Q(language__in=[lang.upper() for lang in get_enabled_languages(search_settings)])
            if search_settings.filterSettings.languages
            else ~Q(pk__in=[])
        )
        includes_tag_filter = (
            (
                Q(tags__contains=search_settings.filterSettings.includesTags)
                | Q(tags__contained_by=search_settings.filterSettings.includesTags)
            )
            if search_settings.filterSettings.includesTags
            else ~Q(pk__in=[])
        )
        excludes_tag_filter = (
            ~Q(tags__overlap=search_settings.filterSettings.excludesTags)
            if search_settings.filterSettings.excludesTags
            else ~Q(pk__in=[])
        )
        source_order = get_source_order(search_settings=search_settings)
        hits_iterable = Card.objects.filter(
            language_filter,
            includes_tag_filter,
            excludes_tag_filter,
            card_type=CardTypes.CARDBACK,
            source__pk__in=get_enabled_source_pks(search_settings=search_settings),
            dpi__gte=search_settings.filterSettings.minimumDPI,
            dpi__lte=search_settings.filterSettings.maximumDPI,
            size__lte=get_scaled_maximum_size(search_settings=search_settings),
        ).order_by(*order_by)
        hits = sorted(hits_iterable, key=lambda card: source_order[card.source.pk])
        cardbacks = [card.identifier for card in hits]
    else:
        cardbacks = [card.identifier for card in Card.objects.filter(card_type=CardTypes.CARDBACK).order_by(*order_by)]
    return cardbacks


def get_new_cards_paginator(source: Source) -> Paginator[Card]:
    now = timezone.now()
    cards = (
        Card.objects.for_serialisation()
        .filter(source=source, date_created__lt=now, date_created__gte=now - dt.timedelta(days=NEW_CARDS_DAYS))
        .order_by("-date_created", "name")
    )
    return Paginator(cards, NEW_CARDS_PAGE_SIZE)


__all__ = [
    "POPULARITY_SORT_FIELDS",
    "get_search",
    "retrieve_card_identifiers",
    "retrieve_cardback_identifiers",
    "get_new_cards_paginator",
]
