import itertools
import uuid
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any, ClassVar, Optional, Self, cast

from django_stubs_ext.db.models.manager import RelatedManager

from django.contrib.auth.models import User
from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex, OpClass
from django.contrib.postgres.search import SearchVector
from django.db import models, transaction
from django.db.models.functions import Coalesce, Collate, JSONObject
from django.utils import dateformat, timezone
from django.utils.translation import gettext_lazy

from cardpicker.constants import DATE_FORMAT, MAX_SIZE_MB, NSFW
from cardpicker.schema_types import CanonicalArtistClass as SerialisedCanonicalArtist
from cardpicker.schema_types import CanonicalCardClass as SerialisedCanonicalCard
from cardpicker.schema_types import Card as SerialisedCard
from cardpicker.schema_types import CardType, ChildElement, DownloadCounts, Game, SourceContribution, SourceType
from cardpicker.schema_types import Source as SerialisedSource
from cardpicker.schema_types import Tag as SerialisedTag
from cardpicker.search.sanitisation import canonical_card_face_name_to_searchable
from cardpicker.sources.source_types import SourceTypeChoices


class Games(models.TextChoices):
    MTG = (Game.MTG.value, gettext_lazy(Game.MTG.value))


class Faces(models.TextChoices):
    FRONT = ("FRONT", gettext_lazy("Front"))
    BACK = ("BACK", gettext_lazy("Back"))


class CardTypes(models.TextChoices):
    CARD = (CardType.CARD.name, gettext_lazy(CardType.CARD.value.title()))
    CARDBACK = (CardType.CARDBACK.name, gettext_lazy(CardType.CARDBACK.value.title()))
    TOKEN = (CardType.TOKEN.name, gettext_lazy(CardType.TOKEN.value.title()))


class Cardstocks(models.TextChoices):
    S30_NONFOIL = ("S30_FOIL", gettext_lazy("S30 (Standard Smooth)"))
    S30_FOIl = ("S30_NONFOIL", gettext_lazy("S30 (Standard Smooth) — Foil"))
    S33_NONFOIL = ("S33_FOIL", gettext_lazy("S33 (Superior Smooth)"))
    S33_FOIl = ("S33_NONFOIL", gettext_lazy("S33 (Superior Smooth) — Foil"))
    M31_NONFOIL = ("M31_FOIL", gettext_lazy("M31 (Linen)"))
    M31_FOIl = ("M31_NONFOIL", gettext_lazy("M31 (Linen) — Foil"))
    P10_NONFOIL = ("P10_NONFOIL", gettext_lazy("P10 (Plastic)"))


class CanonicalExpansion(models.Model):
    identifier = models.UUIDField(unique=True)
    code = models.CharField()
    name = models.CharField()
    game = models.CharField(max_length=20, choices=Games.choices)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["code"],
                name="canonical_expansion_unique_code",
                deferrable=models.Deferrable["DEFERRED"],
            ),
            models.UniqueConstraint(
                fields=["name"],
                name="canonical_expansion_unique_name",
                deferrable=models.Deferrable["DEFERRED"],
            ),
        ]

    def __str__(self) -> str:
        return f"[{self.code.upper()}] {self.name}"


class CanonicalArtist(models.Model):
    name = models.CharField(unique=True)

    def __str__(self) -> str:
        return self.name

    def serialise(self) -> SerialisedCanonicalArtist:
        return SerialisedCanonicalArtist(name=self.name)


class FoldCardName(models.Func):
    function = "fold_card_name"
    output_field = models.TextField()


class CanonicalCard(models.Model):
    if TYPE_CHECKING:
        faces: RelatedManager["CanonicalCardFace"]

    identifier = models.UUIDField(unique=True)
    canonical_id = models.UUIDField()
    artist = models.ForeignKey(to=CanonicalArtist, on_delete=models.CASCADE)
    expansion = models.ForeignKey(to=CanonicalExpansion, on_delete=models.CASCADE)
    collector_number = models.CharField(max_length=16)
    is_default = models.BooleanField(default=False)

    @property
    def name(self) -> str:
        return " // ".join(face.name for face in self.faces.all())

    def __str__(self) -> str:
        return f"{self.name} [{self.expansion.code.upper()} {self.collector_number}]"

    class Meta:
        indexes = [models.Index(fields=["canonical_id"], name="canonical_oracle_id")]
        constraints = [
            models.UniqueConstraint(
                fields=["expansion", "collector_number"],
                name="canonicalcard_unique_expansion_collector_number",
                deferrable=models.Deferrable["DEFERRED"],
            ),
            models.UniqueConstraint(
                fields=["canonical_id"],
                condition=models.Q(is_default=True),
                name="canonicalcard_unique_default_per_canonical_id",
            ),
        ]

    def serialise(self, thumbnails: dict[str, str] | None = None) -> SerialisedCanonicalCard:
        if thumbnails is None:
            thumbnails = self.faces.values("small_thumbnail_url", "medium_thumbnail_url").get(position=0)
        return SerialisedCanonicalCard(
            canonicalId=str(self.canonical_id),
            collectorNumber=self.collector_number,
            expansionCode=self.expansion.code,
            expansionName=self.expansion.name,
            identifier=str(self.identifier),
            smallThumbnailUrl=thumbnails["small_thumbnail_url"],
            mediumThumbnailUrl=thumbnails["medium_thumbnail_url"],
        )


class CanonicalCardFace(models.Model):
    canonical_card = models.ForeignKey(CanonicalCard, related_name="faces", on_delete=models.CASCADE)
    position = models.PositiveSmallIntegerField()
    name = models.TextField(db_index=True)
    searchq = models.TextField(editable=False)
    image_hash = models.BigIntegerField(default=0)
    small_thumbnail_url = models.CharField(blank=True)
    medium_thumbnail_url = models.CharField(blank=True)

    def __str__(self) -> str:
        return self.name

    def save(self, *args: Any, **kwargs: Any) -> None:
        update_fields = kwargs.get("update_fields")
        if update_fields is None or "name" in update_fields:
            self.searchq = canonical_card_face_name_to_searchable(self.name)
            if update_fields is not None:
                kwargs["update_fields"] = {*update_fields, "searchq"}
        super().save(*args, **kwargs)

    class Meta:
        ordering = ["position"]
        indexes = [
            models.Index(FoldCardName("searchq"), name="canonical_face_name_exact"),
            GinIndex(OpClass(FoldCardName("searchq"), name="gin_trgm_ops"), name="canonical_face_name_trigram"),
        ]
        constraints = [
            models.UniqueConstraint(fields=["canonical_card", "position"], name="canonical_face_unique_position"),
        ]


class Source(models.Model):
    key = models.CharField(max_length=50, unique=True)  # must be a valid HTML id
    user = models.ForeignKey(to=User, on_delete=models.SET_NULL, null=True, blank=True)
    name = models.CharField(max_length=50, unique=True)  # human-readable name
    identifier = models.CharField(max_length=200, unique=True)  # e.g. drive ID, root directory path
    source_type = models.CharField(
        max_length=20, choices=SourceTypeChoices.choices, default=SourceTypeChoices.GOOGLE_DRIVE
    )
    external_link = models.CharField(max_length=200, blank=True, null=True)
    description = models.CharField(max_length=400, blank=True)
    ordinal = models.IntegerField(default=0)  # TODO: why is this not unique?
    is_paused = models.BooleanField(default=False, verbose_name="Paused")
    is_public = models.BooleanField(default=True, verbose_name="Public")

    def __str__(self) -> str:
        (qty_total, qty_cards, qty_cardbacks, qty_tokens, _) = self.count()
        return (
            f"[{self.ordinal}.] {self.name} "
            f"[{qty_total} total: {qty_cards} cards, {qty_cardbacks} cardbacks, {qty_tokens} tokens]"
        )

    def count(self) -> tuple[str, str, str, str, float]:
        counts = Card.objects.filter(source=self).aggregate(
            total=models.Count("pk"),
            cards=models.Count("pk", filter=models.Q(card_type=CardTypes.CARD)),
            cardbacks=models.Count("pk", filter=models.Q(card_type=CardTypes.CARDBACK)),
            tokens=models.Count("pk", filter=models.Q(card_type=CardTypes.TOKEN)),
            avg_dpi=models.Avg("dpi", default=0),
        )
        return (
            f"{counts['total']:,d}",
            f"{counts['cards']:,d}",
            f"{counts['cardbacks']:,d}",
            f"{counts['tokens']:,d}",
            int(counts["avg_dpi"]),
        )

    class Meta:
        ordering = ["ordinal"]

    def serialise(self) -> SerialisedSource:
        # note: `identifier` should not be exposed here.
        return SerialisedSource(
            pk=self.pk,
            key=self.key,
            name=self.name,
            sourceType=SourceType(SourceTypeChoices[self.source_type].label),
            externalLink=self.format_external_link(),
            description=self.description,
        )

    def to_dict(self) -> dict[str, Any]:
        return self.serialise().model_dump()

    def format_external_link(self) -> str | None:
        if self.is_public and self.external_link:
            return self.external_link
        return None


if TYPE_CHECKING:

    class SourceWithContributions(Source):
        cards: int
        cardbacks: int
        tokens: int
        avg_dpi: float | None
        total_size: int


def summarise_contributions() -> tuple[list[SourceContribution], dict[str, int], int]:
    contributions = (
        Source.objects.alias(
            active_cards=models.FilteredRelation("card", condition=models.Q(card__deactivated_at__isnull=True))
        )
        .annotate(
            cards=models.Count("active_cards", filter=models.Q(active_cards__card_type=CardTypes.CARD)),
            cardbacks=models.Count("active_cards", filter=models.Q(active_cards__card_type=CardTypes.CARDBACK)),
            tokens=models.Count("active_cards", filter=models.Q(active_cards__card_type=CardTypes.TOKEN)),
            avg_dpi=models.Avg("active_cards__dpi"),
            total_size=models.Sum("active_cards__size", default=0),
        )
        .order_by("ordinal", "name")
    )
    sources = []
    card_count_by_type: dict[str, int] = {card_type: 0 for card_type in CardTypes}
    total_database_size = 0
    for source in cast("models.QuerySet[SourceWithContributions]", contributions):
        sources.append(
            SourceContribution(
                name=source.name,
                sourceType=SourceType(SourceTypeChoices[source.source_type].label),
                externalLink=source.format_external_link(),
                description=source.description,
                qtyCards=f"{source.cards:,d}",
                qtyCardbacks=f"{source.cardbacks:,d}",
                qtyTokens=f"{source.tokens:,d}",
                avgdpi=f"{source.avg_dpi:.2f}" if source.avg_dpi is not None else "0",
                size=f"{source.total_size / 1_000_000_000:.2f} GB",
            )
        )
        card_count_by_type[CardTypes.CARD] += source.cards
        card_count_by_type[CardTypes.CARDBACK] += source.cardbacks
        card_count_by_type[CardTypes.TOKEN] += source.tokens
        total_database_size += source.total_size
    return sources, card_count_by_type, total_database_size


EFFECTIVE_PRINTING = Coalesce("canonical_card", "inferred_canonical_card")
DEFAULT_BROWSE_FILTERS = (
    models.Q(dpi__range=(0, 1500), size__lte=MAX_SIZE_MB * 1_000_000)
    & ~models.Q(tags__overlap=[NSFW])
    & models.Q(deactivated_at__isnull=True)
)


class CardQuerySet(models.QuerySet["Card"]):
    def for_serialisation(self) -> Self:
        front = CanonicalCardFace.objects.filter(canonical_card=models.OuterRef("printing"), position=0).annotate(
            thumbnails=JSONObject(
                small_thumbnail_url="small_thumbnail_url", medium_thumbnail_url="medium_thumbnail_url"
            )
        )
        return (
            self.with_download_counts()
            .alias(printing=EFFECTIVE_PRINTING)
            .annotate(canonical_thumbnails=models.Subquery(front.values("thumbnails")))
            .select_related(
                "source",
                "canonical_card__expansion",
                "canonical_card__artist",
                "inferred_canonical_card__expansion",
                "canonical_artist",
            )
        )

    def with_download_counts(self) -> Self:
        today = date.today()
        return self.annotate(
            total_downloads=models.Sum("download_counts__count", default=0),
            downloads_today=models.Sum(
                "download_counts__count", filter=models.Q(download_counts__date=today), default=0
            ),
            downloads_this_week=models.Sum(
                "download_counts__count",
                filter=models.Q(download_counts__date__gte=today - timedelta(days=7)),
                default=0,
            ),
            downloads_this_month=models.Sum(
                "download_counts__count", filter=models.Q(download_counts__date__gte=today.replace(day=1)), default=0
            ),
        )


class ActiveCardManager(models.Manager["Card"]):
    if TYPE_CHECKING:

        def for_serialisation(self) -> CardQuerySet: ...

        def filter(self, *args: Any, **kwargs: Any) -> CardQuerySet: ...

    def get_queryset(self) -> models.QuerySet["Card"]:
        return super().get_queryset().filter(deactivated_at__isnull=True)


class Card(models.Model):
    objects: ClassVar[ActiveCardManager] = ActiveCardManager.from_queryset(  # ty: ignore[incompatible-mutable-override]
        CardQuerySet
    )()
    all_objects = CardQuerySet.as_manager()

    card_type = models.CharField(max_length=20, choices=CardTypes.choices, default=CardTypes.CARD)
    identifier = models.CharField(max_length=200, unique=True)
    name = models.CharField(max_length=200)
    priority = models.IntegerField(default=0)
    source = models.ForeignKey(Source, on_delete=models.CASCADE)
    source_verbose = models.CharField(max_length=50)
    folder_location = models.CharField(max_length=300)
    dpi = models.IntegerField(default=0)
    searchq = models.CharField(max_length=200)
    extension = models.CharField(max_length=200)
    date_created = models.DateTimeField(default=datetime.now)
    date_modified = models.DateTimeField(default=datetime.now)
    deactivated_at = models.DateTimeField(null=True, blank=True)
    size = models.IntegerField()
    tags = ArrayField(models.CharField(max_length=20), default=list, blank=True)  # null=True is just for admin panel
    language = models.CharField(max_length=5)
    canonical_card = models.ForeignKey(
        CanonicalCard, on_delete=models.SET_NULL, blank=True, null=True, related_name="canonical_card"
    )
    canonical_artist = models.ForeignKey(to=CanonicalArtist, on_delete=models.CASCADE, blank=True, null=True)
    inferred_canonical_card = models.ForeignKey(
        CanonicalCard, on_delete=models.SET_NULL, blank=True, null=True, related_name="inferred_canonical_card"
    )
    image_hash = models.BigIntegerField()

    def __str__(self) -> str:
        return (
            f"[{self.source.name}] "
            f"<{self.language}> "
            f"{self.name} "
            f"[Type: {self.card_type}, "
            f"Identifier: {self.identifier}, "
            f"Uploaded: {self.date_created.strftime('%d/%m/%Y')}, "
            f"Priority: {self.priority}]"
        )

    def serialise(self) -> SerialisedCard:
        printing = self.canonical_card or self.inferred_canonical_card
        return SerialisedCard(
            identifier=self.identifier,
            cardType=CardType(self.card_type),
            name=self.name,
            priority=self.priority,
            # TODO: consider only including source_pk here. reference the other data from sourceDocuments in frontend
            source=self.source.key,
            sourceName=self.source.name,
            sourceId=self.source.pk,
            sourceVerbose=self.source_verbose,
            sourceType=self.get_source_type(),
            sourceExternalLink=self.get_source_external_link(),
            dpi=self.dpi,
            searchq=self.searchq,
            extension=self.extension,
            dateCreated=dateformat.format(self.date_created, DATE_FORMAT),
            dateModified=dateformat.format(self.date_modified, DATE_FORMAT),
            size=self.size,
            smallThumbnailUrl=self.get_small_thumbnail_url() or "",
            mediumThumbnailUrl=self.get_medium_thumbnail_url() or "",
            tags=sorted(self.tags),
            language=self.language,
            downloads=DownloadCounts(
                today=self.get_downloads_today(),
                thisWeek=self.get_downloads_this_week(),
                thisMonth=self.get_downloads_this_month(),
                total=self.get_total_downloads(),
            ),
            canonicalCard=printing.serialise(getattr(self, "canonical_thumbnails", None)) if printing else None,
            canonicalArtist=(
                self.canonical_artist.serialise()
                if self.canonical_artist
                else (self.canonical_card.artist.serialise() if self.canonical_card else None)
            ),
        )

    def to_dict(self) -> dict[str, Any]:
        return self.serialise().model_dump()

    # These read from ORM-annotated values (Coalesce Sum over download_counts). Using getattr avoids
    # an extra query per card when the queryset wasn't annotated — unannotated callers get 0 instead.
    def get_total_downloads(self) -> int:
        return getattr(self, "total_downloads", None) or 0

    def get_downloads_today(self) -> int:
        return getattr(self, "downloads_today", None) or 0

    def get_downloads_this_week(self) -> int:
        return getattr(self, "downloads_this_week", None) or 0

    def get_downloads_this_month(self) -> int:
        return getattr(self, "downloads_this_month", None) or 0

    def get_source_name(self) -> str:
        return self.source.name

    def get_source_external_link(self) -> Optional[str]:
        return self.source.format_external_link()

    def get_source_type(self) -> SourceType:
        return SourceType(SourceTypeChoices[self.source.source_type].label)

    def get_source_type_choices(self) -> SourceTypeChoices:
        return SourceTypeChoices.from_source_type_schema(self.get_source_type())

    def get_small_thumbnail_url(self) -> Optional[str]:
        return SourceTypeChoices.get_source_type(self.get_source_type_choices()).get_small_thumbnail_url(
            self.identifier
        )

    def get_medium_thumbnail_url(self) -> Optional[str]:
        return SourceTypeChoices.get_source_type(self.get_source_type_choices()).get_medium_thumbnail_url(
            self.identifier
        )

    class Meta:
        ordering = ["-priority"]
        indexes = [
            models.Index(EFFECTIVE_PRINTING, name="card_effective_printing"),
            models.Index(FoldCardName("searchq"), name="card_name_exact"),
            GinIndex(SearchVector(FoldCardName("searchq"), config="simple"), name="card_name_words"),
            models.Index(
                fields=["source", "card_type"],
                condition=DEFAULT_BROWSE_FILTERS,
                include=["tags"],
                name="card_active_browse_tags",
            ),
            models.Index(
                fields=["date_created"],
                include=["source", "card_type", "searchq", "id", "tags"],
                condition=DEFAULT_BROWSE_FILTERS,
                name="card_active_browse_created",
            ),
            models.Index(fields=["date_created"], name="card_created"),
            models.Index(fields=["date_modified"], name="card_modified"),
            models.Index(Collate("searchq", "C"), "id", name="card_name_sort"),
        ]


class Tag(models.Model):
    name = models.CharField(unique=True)
    # null=True is just for admin panel
    aliases = ArrayField(models.CharField(max_length=200), default=list, blank=True)
    is_disabled_by_default = models.BooleanField(default=False)
    parent = models.ForeignKey(to="Tag", null=True, blank=True, on_delete=models.SET_NULL)

    def __str__(self) -> str:
        return self.name

    def serialise(self, children_by_parent: dict[int, list[Self]], parent_name: str | None = None) -> SerialisedTag:
        return SerialisedTag(
            name=self.name,
            aliases=self.aliases,
            isDisabledByDefault=self.name == NSFW or self.is_disabled_by_default,
            parent=parent_name,
            children=[
                ChildElement(**child.serialise(children_by_parent, self.name).model_dump())
                for child in children_by_parent.get(self.pk, [])
            ],
        )

    @classmethod
    def default_excluded_tags(cls) -> list[str]:
        disabled = cls.objects.filter(is_disabled_by_default=True).exclude(name=NSFW).order_by("name")
        return [NSFW, *disabled.values_list("name", flat=True)]

    @classmethod
    def get_tags(cls) -> dict[str, list[str]]:
        return {tag.name: tag.aliases for tag in Tag.objects.all()}


class DFCPair(models.Model):
    front = models.CharField(max_length=200, unique=True)
    back = models.CharField(max_length=200)

    def __str__(self) -> str:
        return "{} // {}".format(self.front, self.back)


# https://simpleisbetterthancomplex.com/article/2021/07/08/what-you-should-know-about-the-django-user-model.html


def get_default_cardback() -> Optional[Card]:
    return Card.objects.filter(card_type=CardTypes.CARDBACK).order_by("-priority").first()


class Project(models.Model):
    key = models.UUIDField(default=uuid.uuid4, unique=True)
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True)
    user = models.ForeignKey(to=User, on_delete=models.CASCADE)
    date_created = models.DateTimeField(default=timezone.now)
    date_modified = models.DateTimeField(default=timezone.now)
    cardback = models.ForeignKey(to=Card, on_delete=models.SET_NULL, null=True, default=get_default_cardback)
    cardstock = models.CharField(max_length=20, choices=Cardstocks.choices, default=Cardstocks.S30_NONFOIL)

    def get_project_size(self) -> int:
        max_slot: Optional[int] = ProjectMember.objects.filter(project=self).aggregate(models.Max("slot"))["slot__max"]
        if max_slot is None:
            return 0
        return max_slot + 1

    def get_project_members(self) -> dict[str, dict[str, list[dict[str, Any]]]]:  # TODO: horrific typing
        members = ProjectMember.objects.filter(project=self).select_related("card")
        # TODO: consider rewriting this to groupby in SQL
        return {
            face: {
                query: [value.to_dict() for value in more_values]
                for query, more_values in itertools.groupby(values, key=lambda x: x.query)
            }
            for face, values in itertools.groupby(
                sorted(members, key=lambda x: (x.face, x.query)), key=lambda x: x.face
            )
        }

    def set_project_members(self, records: dict[str, dict[str, list[dict[str, Any]]]]) -> None:
        """
        Synchronise the members of this project with the contents of `records`.

        :param records: A set of records which follow the schema of `get_project_members`.
        :return: None
        """
        selections = [
            (face, query, record["slot"], record.get("card_identifier"))
            for face in Faces
            for query, values in records.get(face, {}).items()
            for record in values
        ]
        identifiers = {identifier for _, _, _, identifier in selections if identifier is not None}
        card_ids = dict(Card.objects.filter(identifier__in=identifiers).values_list("identifier", "pk"))
        unavailable = {
            (member.face, member.query, member.slot): member.card_id
            for member in ProjectMember.objects.filter(project=self, card__deactivated_at__isnull=False)
        }
        members = [
            ProjectMember(
                project=self,
                card_id=card_ids.get(identifier) if identifier is not None else unavailable.get((face, query, slot)),
                slot=slot,
                query=query,
                face=face,
            )
            for face, query, slot, identifier in selections
        ]
        with transaction.atomic():
            ProjectMember.objects.filter(project=self).delete()
            ProjectMember.objects.bulk_create(members)

    def to_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "name": self.name,
            "user_username": self.user.username,
            "date_created": dateformat.format(self.date_created, DATE_FORMAT),
            "date_modified": dateformat.format(self.date_modified, DATE_FORMAT),
            "project_size": self.get_project_size(),
        }

    def __str__(self) -> str:
        project_size = self.get_project_size()
        return f"{self.name}: Belongs to {self.user}, has {project_size} card{'s' if project_size != 1 else ''}"


class ProjectMember(models.Model):
    card = models.ForeignKey(to=Card, on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey(to=Project, on_delete=models.CASCADE)
    query = models.CharField(max_length=200)
    slot = models.IntegerField()
    face = models.CharField(max_length=5, choices=Faces.choices, default=Faces.FRONT)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["card", "project", "slot", "face"], name="projectmember_unique")]

    def to_dict(self) -> dict[str, Any]:
        return {
            "card_identifier": self.card.identifier if self.card and self.card.deactivated_at is None else None,
            "query": self.query,
            "slot": self.slot,
            "face": self.face,
        }


class DownloadCount(models.Model):
    date = models.DateField()
    card = models.ForeignKey("Card", on_delete=models.CASCADE, related_name="download_counts")
    count = models.IntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["date", "card"], name="unique_downloadcount_date_card")]

    @classmethod
    def record(cls, identifiers: list[str]) -> None:
        today = date.today()
        card_ids = list(Card.objects.filter(identifier__in=identifiers).values_list("id", flat=True))
        with transaction.atomic():
            cls.objects.bulk_create([cls(date=today, card_id=card_id) for card_id in card_ids], ignore_conflicts=True)
            cls.objects.filter(date=today, card_id__in=card_ids).update(count=models.F("count") + 1)


__all__ = [
    "Faces",
    "CardTypes",
    "Cardstocks",
    "Games",
    "CanonicalArtist",
    "CanonicalExpansion",
    "CanonicalCard",
    "CanonicalCardFace",
    "Source",
    "summarise_contributions",
    "Card",
    "Tag",
    "DFCPair",
    "get_default_cardback",
    "Project",
    "ProjectMember",
    "DownloadCount",
]
