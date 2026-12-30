from django.contrib import admin
from django.db.models import QuerySet
from django.http import HttpRequest

from .models import (
    CanonicalArtist,
    CanonicalCard,
    CanonicalCardFace,
    CanonicalExpansion,
    Card,
    DFCPair,
    DownloadCount,
    Project,
    ProjectMember,
    Source,
    Tag,
)


# Register your models here.
@admin.register(Tag)
class AdminTag(admin.ModelAdmin[Tag]):
    list_display = ("name",)
    search_fields = ("name",)


@admin.register(Card)
class AdminCard(admin.ModelAdmin[Card]):
    list_display = ("identifier", "name", "source", "dpi", "date_created", "tags", "deactivated_at")
    list_filter = (("deactivated_at", admin.EmptyFieldListFilter),)
    search_fields = ("identifier", "name")
    raw_id_fields = ["canonical_card", "inferred_canonical_card"]

    def get_queryset(self, request: HttpRequest) -> QuerySet[Card]:
        return Card.all_objects.all()


@admin.register(DFCPair)
class AdminDFCPair(admin.ModelAdmin[DFCPair]):
    list_display = ("front", "back")
    search_fields = ("front",)


@admin.register(Source)
class AdminSource(admin.ModelAdmin[Source]):
    list_display = ("name", "identifier", "contribution", "description")
    search_fields = ("name", "identifier")

    def contribution(self, obj: Source) -> str:
        qty_all, qty_cards, qty_cardbacks, qty_tokens, avgdpi = obj.count()

        return "{} images - {} cards, {} cardbacks, and {} tokens @ {} DPI on average".format(
            qty_all, qty_cards, qty_cardbacks, qty_tokens, avgdpi
        )


@admin.register(Project)
class AdminProject(admin.ModelAdmin[Project]):
    list_display = ("key", "name", "user", "date_created", "date_modified", "cardback", "cardstock")


@admin.register(ProjectMember)
class AdminCardProjectMembership(admin.ModelAdmin[ProjectMember]):
    list_display = ("card_id", "project", "query", "slot", "face")


@admin.register(CanonicalArtist)
class AdminCanonicalArtist(admin.ModelAdmin[CanonicalArtist]):
    list_display = ("name",)
    search_fields = ("name",)


@admin.register(CanonicalExpansion)
class AdminCanonicalExpansion(admin.ModelAdmin[CanonicalExpansion]):
    list_display = ("code", "name", "game")
    search_fields = ("code", "name")


class CanonicalCardFaceInline(admin.TabularInline):
    model = CanonicalCardFace
    extra = 0
    min_num = 1


@admin.register(CanonicalCard)
class AdminCanonicalCard(admin.ModelAdmin[CanonicalCard]):
    list_display = ("identifier", "name", "expansion", "collector_number", "is_default")
    search_fields = ("faces__name",)
    inlines = [CanonicalCardFaceInline]

    def get_queryset(self, request: HttpRequest) -> QuerySet[CanonicalCard]:
        return super().get_queryset(request).prefetch_related("faces")


@admin.register(DownloadCount)
class AdminDownloadCount(admin.ModelAdmin[DownloadCount]):
    list_display = ("date", "card", "count")
    list_filter = ("date",)
