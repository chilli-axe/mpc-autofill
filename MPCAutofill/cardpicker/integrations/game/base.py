import time
import uuid
from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from itertools import batched
from pathlib import Path
from typing import Any, Callable, Optional, Type
from urllib.parse import urljoin, urlparse

import requests
import sentry_sdk
from bulk_sync import bulk_sync

from django.db import transaction

from cardpicker.models import (
    CanonicalArtist,
    CanonicalCard,
    CanonicalCardFace,
    CanonicalExpansion,
    DFCPair,
)
from cardpicker.schema_types import Game
from cardpicker.search.sanitisation import canonical_card_face_name_to_searchable
from cardpicker.utils import section_timer


def default_is_response_valid(response: requests.Response) -> bool:
    return response.status_code == 200


class ImportSite(ABC):
    """
    Abstract base class for an import site integration. These should facilitate importing a list of cards
    based on a supplied URL.
    """

    @staticmethod
    @abstractmethod
    def get_host_names() -> list[str]:
        """
        Returns the host names for this import site, e.g. ["google.com", "www.google.com"].
        """

        ...

    @classmethod
    @abstractmethod
    def retrieve_card_list(cls, url: str) -> str:
        """
        Takes a URL pointing to a card list hosted on this class's site, queries the site's API / whatever for
        the card list, formats it and returns it.
        """

        ...

    @classmethod
    def request(
        cls,
        path: str,
        method: str = "GET",
        is_response_valid: Callable[[requests.Response], bool] = default_is_response_valid,
        netloc: Optional[str] = None,
        headers: Optional[dict[str, Any]] = None,
        data: dict[str, str] | None = None,
    ) -> requests.Response:
        url = urljoin(f"https://{netloc or cls.get_host_names()[0]}", path)
        response = requests.request(url=url, method=method, headers=headers, data=data)
        if not is_response_valid(response):
            sentry_sdk.capture_message(response.text)
            raise cls.InvalidURLException(url)
        return response

    class InvalidURLException(Exception):
        def __init__(self, url: str) -> None:
            super().__init__(
                f"There was a problem with importing your list from {self.__class__.__name__} at URL {url}. "
                f"Check that your URL is correct and try again."
            )


@dataclass
class CanonicalCardData:
    cards: list[CanonicalCard]
    faces: list[CanonicalCardFace]
    artists: list[CanonicalArtist]
    default_identifiers: set[uuid.UUID]


class GameIntegration(ABC):
    """
    Abstract base class for a game integration. These collect code to integrate with a specific card game
    to enrich the app and tailor it more closely to the community's expectations.
    """

    # region abstract methods

    @classmethod
    @abstractmethod
    def get_game(cls) -> Game: ...

    @classmethod
    @abstractmethod
    def get_canonical_card_source(cls) -> str: ...

    @classmethod
    @abstractmethod
    def get_dfc_pairs(cls) -> list[DFCPair]: ...

    @classmethod
    @abstractmethod
    def get_import_sites(cls) -> list[Type[ImportSite]]: ...

    @staticmethod
    @abstractmethod
    def compute_image_hash(card_face: CanonicalCardFace) -> None: ...

    @classmethod
    @abstractmethod
    def get_canonical_cards_and_artists(
        cls,
        default_cards_path: Path | None = None,
        oracle_cards_path: Path | None = None,
        hash_thumbnails: bool = False,
    ) -> CanonicalCardData: ...

    @classmethod
    @abstractmethod
    def get_canonical_expansions(cls) -> list[CanonicalExpansion]: ...

    # endregion

    @classmethod
    def query_import_site(cls, url: Optional[str]) -> Optional[str]:
        if url is None:
            raise ValueError("No decklist URL provided.")
        netloc = urlparse(url).netloc
        for site in cls.get_import_sites():
            if netloc in site.get_host_names():
                text = site.retrieve_card_list(url)
                cleaned_text = "\n".join(
                    [stripped_line for line in text.split("\n") if len(stripped_line := line.strip()) > 0]
                )
                if len(cleaned_text) > 0:
                    return cleaned_text
        return None

    @classmethod
    def import_canonical_cards_and_artists(
        cls,
        default_cards_path: Path | None = None,
        oracle_cards_path: Path | None = None,
        hash_thumbnails: bool = False,
    ) -> None:
        @section_timer("retrieve_all_cards_and_identifiers")
        def retrieve_all_cards_and_identifiers() -> CanonicalCardData:
            return cls.get_canonical_cards_and_artists(
                default_cards_path=default_cards_path,
                oracle_cards_path=oracle_cards_path,
                hash_thumbnails=hash_thumbnails,
            )

        @section_timer("bulk_sync_canonical_artists")
        def bulk_sync_artists(artists_: list[CanonicalArtist]) -> None:
            print(f"Bulk syncing {len(artists_)} canonical artists...")
            bulk_sync(new_models=artists_, key_fields=["name"], db_class=CanonicalArtist, filters=None)

        @section_timer("backfill_thumbnail_hashes")
        def backfill_thumbnail_hashes() -> None:
            missing = CanonicalCardFace.objects.filter(
                image_hash=0, canonical_card__expansion__game=cls.get_game()
            ).exclude(small_thumbnail_url="")
            card_faces = missing.only("image_hash", "small_thumbnail_url").order_by("pk")
            with ThreadPoolExecutor(max_workers=10) as pool:
                for batch in batched(card_faces.iterator(), 100):
                    list(pool.map(cls.compute_image_hash, batch))
                    missing.bulk_update([card_face for card_face in batch if card_face.image_hash], ["image_hash"])

        @section_timer("add_canonical_cards")
        def add_cards(cards_: list[CanonicalCard]) -> None:
            print(f"Adding {len(cards_)} canonical cards...")
            CanonicalCard.objects.bulk_create(objs=cards_)

        @section_timer("add_canonical_card_faces")
        def add_card_faces(card_faces_: list[CanonicalCardFace]) -> None:
            print(f"Syncing {len(card_faces_)} canonical card faces...")
            for face in card_faces_:
                face.searchq = canonical_card_face_name_to_searchable(face.name)
            CanonicalCardFace.objects.bulk_create(
                card_faces_,
                update_conflicts=True,
                unique_fields=["canonical_card", "position"],
                update_fields=["name", "searchq", "small_thumbnail_url", "medium_thumbnail_url", "image_hash"],
            )

        data = retrieve_all_cards_and_identifiers()
        if hash_thumbnails:
            backfill_thumbnail_hashes()
        with transaction.atomic():
            bulk_sync_artists(artists_=data.artists)
            cards = CanonicalCard.objects.filter(expansion__game=cls.get_game())
            cards.filter(is_default=True).update(is_default=False)
            add_cards(cards_=data.cards)
            cards.filter(identifier__in=data.default_identifiers).update(is_default=True)
            add_card_faces(card_faces_=data.faces)

    @classmethod
    def import_canonical_expansions(cls) -> None:
        print("Retrieving all expansions...")
        t0 = time.time()
        expansions = cls.get_canonical_expansions()
        t1 = time.time()
        print(f"Retrieved {len(expansions)} expansions in {round(t1 - t0, 2)} seconds.")

        print("Beginning expansion bulk sync...")
        bulk_sync(new_models=expansions, key_fields=["identifier"], db_class=CanonicalExpansion, filters=None)
        t2 = time.time()
        print(f"Bulk synced expansions in {round(t2 - t1, 2)} seconds.")


__all__ = ["CanonicalCardData", "ImportSite", "GameIntegration"]
