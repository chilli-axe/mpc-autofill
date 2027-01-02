import concurrent.futures
import gzip
import logging
import re
import shutil
import time
import uuid
from html import unescape
from io import BytesIO
from itertools import batched
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Type
from urllib.parse import parse_qs, urlparse

import enlighten
import imagehash
import ratelimit
import requests
from PIL import Image
from pydantic import BaseModel

from django.conf import settings

from cardpicker.integrations.game.base import CanonicalCardData, GameIntegration, ImportSite
from cardpicker.models import (
    CanonicalArtist,
    CanonicalCard,
    CanonicalCardFace,
    CanonicalExpansion,
    DFCPair,
)
from cardpicker.schema_types import Game
from cardpicker.utils import (
    get_json_endpoint_rate_limited,
    section_timer,
    twos_complement,
)

logger = logging.getLogger(__name__)

# region import sites

MTG_HEADERS = {"User-Agent": "mpc-autofill/1.0"}


class Aetherhub(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["aetherhub.com", "www.aetherhub.com"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        match = re.fullmatch(r"/Deck/([\w-]+)/?", urlparse(url).path, re.IGNORECASE)
        if not match:
            raise cls.InvalidURLException(url)
        response = cls.request(path=f"Deck/Embedded/{match[1]}", headers=MTG_HEADERS)
        cards = re.findall(r'<a\b[^>]*href="#"[^>]*>\s*(\d+ [^<]+)', response.text)
        if not cards:
            raise cls.InvalidURLException(url)
        return "\n".join(unescape(card.strip()) for card in cards)


class Archidekt(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["archidekt.com", "www.archidekt.com"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path
        regex_results = re.compile(r"^/decks/(.+?)(?:[\#\/].*)?$").search(path)
        if regex_results is None:
            raise cls.InvalidURLException(url)
        deck_id = regex_results.groups()[0]
        if not deck_id:
            raise cls.InvalidURLException(url)
        response_json = cls.request(path=f"api/decks/{deck_id}/").json()
        return "\n".join([f"{x['quantity']} {x['card']['oracleCard']['name']}" for x in response_json["cards"]])


class CubeCobra(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["cubecobra.com", "www.cubecobra.com"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path
        cube_id = path.split("/")[-1]
        response = cls.request(
            path=(
                f"cube/download/plaintext/{cube_id}"
                f"?primary=Color%20Category"
                f"&secondary=Types-Multicolor&tertiary=Mana%20Value"
                f"&quaternary=Alphabetical"
                f"&showother=false"
            ),
            is_response_valid=lambda r: urlparse(r.url).path != "/404",
        )
        # filter out lines like `# mainboard` and `# maybeboard` which were recently introduced by cubecobra
        return "\n".join([x for x in response.text.split("\n") if not x.startswith("# ")])


class Deckstats(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["deckstats.net", "www.deckstats.net"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        match = re.match(r"/decks/(\d+)/(\d+)", urlparse(url).path)
        if not match:
            raise cls.InvalidURLException(url)
        owner_id, deck_id = match.groups()
        response = cls.request(
            path=f"api.php?action=get_deck&id_type=saved&id={deck_id}&key=&owner_id={owner_id}&response_type=json",
            headers=MTG_HEADERS,
        )
        deck = response.json()
        cards = [card for section in deck["sections"] for card in section["cards"]]
        cards.extend(deck["sideboard"])
        return "\n".join(f"{card['amount']} {card['name']}" for card in cards)


class MagicVille(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["magic-ville.com", "www.magic-ville.com"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        qs = parse_qs(url)
        if len(qs) != 1 or len(qs[(key := list(qs.keys()).pop())]) != 1:
            raise cls.InvalidURLException(url)
        deck_id = qs[key].pop()
        response = cls.request(path=f"fr/decks/dl_appr?ref={deck_id}&save=1")
        card_list = response.text
        for x in ["// www.magic-ville.com deck file\r\n", "SB: "]:
            card_list = card_list.replace(x, "")
        if not card_list:
            raise cls.InvalidURLException(url)
        return card_list


class ManaStack(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["manastack.com"]  # www. is explicitly not valid

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path.rstrip("/")
        deck_id = path.split("/")[-1]
        if not deck_id:
            raise cls.InvalidURLException(url)
        response = cls.request(path=f"api/deck/list?slug={deck_id}")
        deck = response.json()["list"]
        cards = deck.get("commander", []) + deck["cards"]
        return "\n".join(f"{item['count']} {item['card']['name']}" for item in cards)


class Moxfield(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["www.moxfield.com", "moxfield.com"]  # moxfield prefers www.

    # Note: requests to the Moxfield API must be rate limited to one request per second.
    @classmethod
    @ratelimit.sleep_and_retry
    @ratelimit.limits(calls=1, period=1)
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path
        deck_id = path.split("/")[-1]
        response = cls.request(
            path=f"v2/decks/all/{deck_id}", netloc="api.moxfield.com", headers={"User-Agent": settings.MOXFIELD_SECRET}
        )
        response_json = response.json()
        card_list = ""
        for category in [
            "commanders",
            "companions",
            "mainboard",
            "sideboard",
            "maybeboard",
        ]:
            for name, info in response_json.get(category, {}).items():
                card_list += f"{info['quantity']} {name}\n"
        for token in response_json.get("tokens", []):
            if token["layout"] == "token":
                card_list += f"t:{token['name']}\n"
        return card_list


class MTGGoldfish(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["www.mtggoldfish.com", "mtggoldfish.com"]  # mtggoldfish prefers www.

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path
        deck_id = path.split("#")[0].split("/")[-1]
        if not deck_id:
            raise cls.InvalidURLException(url)
        response = cls.request(path=f"deck/download/{deck_id}")
        return response.text


class Scryfall(ImportSite):
    @staticmethod
    def get_headers() -> dict[str, Any]:
        return {**MTG_HEADERS, "Accept": "application/json"}

    @staticmethod
    def get_host_names() -> list[str]:
        return ["scryfall.com", "www.scryfall.com"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        path = urlparse(url).path
        deck_id = path.rsplit("#", 1)[0].split("/")[-1]
        if not deck_id:
            raise cls.InvalidURLException(url)
        response = cls.request(
            path=f"decks/{deck_id}/export/text", netloc="api.scryfall.com", headers=cls.get_headers()
        )
        card_list = response.text
        for line_to_remove in ["// Sideboard"]:
            card_list = card_list.replace(line_to_remove, "")
        return card_list


class TappedOut(ImportSite):
    @staticmethod
    def get_host_names() -> list[str]:
        return ["tappedout.net", "www.tappedout.net"]

    @classmethod
    def retrieve_card_list(cls, url: str) -> str:
        match = re.fullmatch(r"/mtg-decks/([\w-]+)/?", urlparse(url).path)
        if not match:
            raise cls.InvalidURLException(url)
        response = cls.request(
            path="api/deck/widget/",
            method="POST",
            headers=MTG_HEADERS,
            data={"deck": match[1], "c": "type", "cols": "6"},
        )
        cards = response.json().get("cards")
        if not cards:
            raise cls.InvalidURLException(url)
        return cards.replace("||", "\n")


# endregion


class BulkDataRow(BaseModel):
    type: str
    jsonl_download_uri: str


class BulkDataResponse(BaseModel):
    data: list[BulkDataRow]


class ImageURIs(BaseModel):
    small: str
    normal: str
    large: str
    png: str
    art_crop: str
    border_crop: str


class CardFace(BaseModel):
    object: str
    name: str
    image_uris: ImageURIs | None = None


class CardRow(BaseModel):
    id: uuid.UUID
    oracle_id: uuid.UUID | None = None
    name: str
    set: str
    collector_number: str
    artist: str
    image_uris: ImageURIs | None = None
    layout: str
    card_faces: list[CardFace] | None = None

    def face_images(self) -> list[tuple[str, ImageURIs]]:
        # Split and Adventure cards share a single image across their logical faces.
        if self.image_uris:
            return [(self.name, self.image_uris)]

        images = []
        for face in self.card_faces or []:
            if face.object != "card_face" or face.image_uris is None:
                return []
            images.append((face.name, face.image_uris))
        return images


class ExpansionRow(BaseModel):
    id: uuid.UUID
    code: str
    name: str


class ExpansionResponse(BaseModel):
    data: list[ExpansionRow]


class BulkDataURLs(BaseModel):
    default_cards: str
    oracle_cards: str


class MTGIntegration(GameIntegration):
    """
    Our Magic: The Gathering integration reads canonical card data from Scryfall and enables reading decklists from some
    popular deckbuilding sites.
    """

    DFC_SCRYFALL_QUERY = "is:dfc -layout:art_series -(layout:double_faced_token -keyword:transform) -is:reversible"
    MELD_SCRYFALL_QUERY = "is:meld"
    DFC_SCRYFALL_URL = f"https://api.scryfall.com/cards/search?q={DFC_SCRYFALL_QUERY}"
    MELD_SCRYFALL_URL = f"https://api.scryfall.com/cards/search?q={MELD_SCRYFALL_QUERY}"

    @classmethod
    def get_game(cls) -> Game:
        return Game.MTG

    @classmethod
    def get_canonical_card_source(cls) -> str:
        return "Scryfall"

    @classmethod
    def query_scryfall_paginated(cls, url: str) -> list[dict[str, Any]]:
        response = get_json_endpoint_rate_limited(url, headers=Scryfall.get_headers())
        data = response["data"]
        while response["has_more"]:
            response = get_json_endpoint_rate_limited(response["next_page"], headers=Scryfall.get_headers())
            data += response["data"]
        return data

    @classmethod
    def get_double_faced_card_pairs(cls) -> list[DFCPair]:
        # query data and construct objects for regular double-faced cards
        dfc_pairs: list[DFCPair] = []
        dfc_data = cls.query_scryfall_paginated(cls.DFC_SCRYFALL_URL)
        print(f"Identified {len(dfc_data)} double-faced cards")
        for item in dfc_data:
            if item["digital"] is True:
                continue
            front_name = item["card_faces"][0]["name"]
            back_name = item["card_faces"][1]["name"]
            dfc_pairs.append(DFCPair(front=front_name, back=back_name))
        return dfc_pairs

    @classmethod
    def get_meld_pairs(cls) -> list[DFCPair]:
        # query data and construct objects for meld pairs

        dfc_pairs: list[DFCPair] = []
        meld_data = cls.query_scryfall_paginated(cls.MELD_SCRYFALL_URL)
        print(f"Identified {len(meld_data)} meld pieces")
        for item in meld_data:
            if "all_parts" not in item:
                card_name = item["name"]
                print(f"Skipping {card_name} (missing key 'all_parts')")
                continue

            card_part_singleton_list = list(filter(lambda part: part["name"] == item["name"], item["all_parts"]))
            meld_result_singleton_list = list(
                filter(lambda part: part["component"] == "meld_result", item["all_parts"])
            )

            if len(card_part_singleton_list) != 1 or len(meld_result_singleton_list) != 1:
                continue

            card_part = card_part_singleton_list.pop()
            meld_result = meld_result_singleton_list.pop()["name"]
            if card_part["component"] == "meld_part":
                is_top = "\n(Melds with " not in item["oracle_text"]
                card_bit = "Top" if is_top else "Bottom"
                dfc_pairs.append(DFCPair(front=item["name"], back=f"{meld_result} {card_bit}"))

        return dfc_pairs

    # region implementation of abstract methods

    @classmethod
    def get_dfc_pairs(cls) -> list[DFCPair]:
        return cls.get_double_faced_card_pairs() + cls.get_meld_pairs()

    @classmethod
    def get_import_sites(cls) -> list[Type[ImportSite]]:
        return [
            Aetherhub,
            Archidekt,
            CubeCobra,
            Deckstats,
            # MagicVille,  # broken by Cloudflare bot protection
            ManaStack,
            *([Moxfield] if settings.MOXFIELD_SECRET else []),
            # MTGGoldfish,  # broken by Cloudflare bot protection
            Scryfall,
            TappedOut,
        ]

    @staticmethod
    def compute_image_hash(card_face: CanonicalCardFace) -> None:
        try:
            response = requests.get(card_face.small_thumbnail_url, headers=Scryfall.get_headers(), timeout=30)
            response.raise_for_status()
            with Image.open(BytesIO(response.content)) as image:
                card_face.image_hash = twos_complement(str(imagehash.phash(image)), 64)
        except (requests.RequestException, OSError) as exc:
            logger.warning("Failed to hash thumbnail %s: %s", card_face.small_thumbnail_url, exc)

    @classmethod
    def get_canonical_cards_and_artists(
        cls,
        default_cards_path: Path | None = None,
        oracle_cards_path: Path | None = None,
        hash_thumbnails: bool = False,
    ) -> CanonicalCardData:
        artists_by_name: dict[str, CanonicalArtist] = {artist.name: artist for artist in CanonicalArtist.objects.all()}
        expansions_by_code: dict[str, CanonicalExpansion] = {
            expansion.code: expansion for expansion in CanonicalExpansion.objects.all()
        }
        existing_cards = CanonicalCard.objects.filter(expansion__game=cls.get_game()).in_bulk(field_name="identifier")
        existing_count = len(existing_cards)
        existing_faces = {
            (face.canonical_card_id, face.position): face
            for face in CanonicalCardFace.objects.filter(canonical_card__expansion__game=cls.get_game())
            .order_by()
            .values_list(
                "id",
                "canonical_card_id",
                "position",
                "name",
                "small_thumbnail_url",
                "medium_thumbnail_url",
                "image_hash",
                named=True,
            )
            .iterator()
        }
        processed: set[uuid.UUID] = set()
        skipped: set[uuid.UUID] = set()
        unmatched: list[tuple[CanonicalCard, list[tuple[str, ImageURIs]]]] = []
        updated_cards: list[CanonicalCard] = []
        default_identifiers: set[uuid.UUID] = set()
        changed_faces: list[CanonicalCardFace] = []
        synced_card_ids: set[int] = set()

        manager = enlighten.get_manager()
        default_cards_counter = manager.counter(desc="Default Cards", unit="ticks")
        oracle_cards_counter = manager.counter(desc="Oracle Cards", unit="ticks")

        cache_dir = Path(settings.BASE_DIR) / "scryfall_cache"
        skip_fetch = default_cards_path is not None and oracle_cards_path is not None
        default_cards_path = default_cards_path or (cache_dir / "default_cards.json")
        oracle_cards_path = oracle_cards_path or (cache_dir / "oracle_cards.json")

        def is_stale(path: Path) -> bool:
            return not path.exists() or time.time() - path.stat().st_mtime > 7 * 24 * 3600

        @section_timer(name="get bulk data URLs")
        def get_bulk_data_urls() -> BulkDataURLs:
            response = requests.get("https://api.scryfall.com/bulk-data", headers=Scryfall.get_headers())
            response.raise_for_status()
            validated_response = BulkDataResponse.model_validate_json(response.text)
            return BulkDataURLs.model_validate(
                {entry.type: entry.jsonl_download_uri for entry in validated_response.data}
            )

        def download_cards(url: str, path: Path) -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=path.parent) as directory:
                download = Path(directory) / path.name
                with requests.get(url, stream=True, headers=MTG_HEADERS) as response:
                    response.raise_for_status()
                    with gzip.GzipFile(fileobj=response.raw, mode="rb") as source, download.open("wb") as target:
                        shutil.copyfileobj(source, target)
                download.replace(path)

        @section_timer(name="cache default cards")
        def cache_default_cards(url: str) -> None:
            if not is_stale(default_cards_path):
                print(f"Using cached default cards at {default_cards_path}")
                return
            print(f"Downloading default cards from {url}")
            download_cards(url, default_cards_path)

        @section_timer(name="cache oracle cards")
        def cache_oracle_cards(url: str) -> None:
            if not is_stale(oracle_cards_path):
                print(f"Using cached oracle cards at {oracle_cards_path}")
                return
            print(f"Downloading oracle cards from {url}")
            download_cards(url, oracle_cards_path)

        def sync_faces(card: CanonicalCard, images: list[tuple[str, ImageURIs]]) -> None:
            if card.pk is not None:
                synced_card_ids.add(card.pk)
            for position, (name, uris) in enumerate(images):
                previous = existing_faces.pop((card.pk, position), None)
                image_hash = 0
                if previous and previous.small_thumbnail_url == uris.small:
                    image_hash = previous.image_hash
                    if (
                        previous.name == name
                        and previous.medium_thumbnail_url == uris.normal
                        and not (hash_thumbnails and uris.small and not image_hash)
                    ):
                        continue
                changed_faces.append(
                    CanonicalCardFace(
                        canonical_card=card,
                        name=name,
                        position=position,
                        small_thumbnail_url=uris.small,
                        medium_thumbnail_url=uris.normal,
                        image_hash=image_hash,
                    )
                )

        def process_row(row: CardRow, is_oracle: bool) -> None:
            if row.layout == "art_series" or row.oracle_id is None:
                return
            if is_oracle:
                default_identifiers.add(row.id)
            if row.id in processed:
                return

            images = row.face_images()
            if not images:
                logger.warning("Skipping %s (%s): missing face image data", row.name, row.id)
                skipped.add(row.id)
                return
            if row.set not in expansions_by_code:
                logger.warning("Skipping card %r: no expansion found with set code %r", row.name, row.set)
                skipped.add(row.id)
                return

            processed.add(row.id)
            if row.artist not in artists_by_name:
                artists_by_name[row.artist] = CanonicalArtist(name=row.artist)
            card = CanonicalCard(
                identifier=row.id,
                canonical_id=row.oracle_id,
                expansion=expansions_by_code[row.set],
                artist=artists_by_name[row.artist],
                collector_number=row.collector_number,
            )
            existing = existing_cards.pop(row.id, None)
            if existing is None:
                unmatched.append((card, images))
                return

            card.pk = existing.pk
            if (
                existing.canonical_id != card.canonical_id
                or existing.expansion_id != card.expansion_id
                or existing.artist_id != card.artist_id
                or existing.collector_number != card.collector_number
            ):
                updated_cards.append(card)
            sync_faces(card, images)

        def process_file(path: Path, counter: enlighten.Counter, is_oracle: bool) -> None:
            with path.open("rb") as f:
                for line in f:
                    line = line.strip().removesuffix(b",")
                    if line in (b"", b"[", b"]"):
                        continue
                    process_row(CardRow.model_validate_json(line), is_oracle)
                    counter.update()

        @section_timer(name="process default cards")
        def process_default_cards() -> None:
            process_file(default_cards_path, default_cards_counter, is_oracle=False)

        @section_timer("process oracle cards")
        def process_oracle_cards() -> None:
            process_file(oracle_cards_path, oracle_cards_counter, is_oracle=True)

        if not skip_fetch:
            bulk_data_urls = get_bulk_data_urls()
            cache_default_cards(bulk_data_urls.default_cards)
            cache_oracle_cards(bulk_data_urls.oracle_cards)
        process_default_cards()
        process_oracle_cards()

        for identifier in skipped:
            existing_cards.pop(identifier, None)
        obsolete = {
            (card.expansion_id, card.collector_number, card.canonical_id): card.pk for card in existing_cards.values()
        }
        inserts = []
        for card, images in unmatched:
            replacement_pk = obsolete.pop((card.expansion_id, card.collector_number, card.canonical_id), None)
            if replacement_pk is None:
                inserts.append(card)
            else:
                card.pk = replacement_pk
                updated_cards.append(card)
            sync_faces(card, images)

        if obsolete and (not processed or len(obsolete) > max(100, existing_count // 10)):
            raise ValueError(f"Refusing to remove {len(obsolete)} cards from a potentially incomplete Scryfall import")

        if hash_thumbnails:
            missing = (face for face in changed_faces if face.small_thumbnail_url and not face.image_hash)
            with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
                for batch in batched(missing, 100):
                    list(pool.map(cls.compute_image_hash, batch))

        return CanonicalCardData(
            new_cards=inserts,
            updated_cards=updated_cards,
            obsolete_card_ids=list(obsolete.values()),
            obsolete_face_ids=[
                face.id for face in existing_faces.values() if face.canonical_card_id in synced_card_ids
            ],
            faces=changed_faces,
            artists=list(artists_by_name.values()),
            default_identifiers=default_identifiers,
        )

    @classmethod
    def get_canonical_expansions(cls) -> list[CanonicalExpansion]:
        response = requests.get("https://api.scryfall.com/sets", headers=Scryfall.get_headers())
        response.raise_for_status()
        parsed_response = ExpansionResponse.model_validate_json(response.text)
        expansions: list[CanonicalExpansion] = [
            CanonicalExpansion(
                identifier=row.id,
                code=row.code,
                name=row.name,
                game=cls.get_game(),
            )
            for row in parsed_response.data
        ]
        return expansions

    # endregion


__all__ = ["MTGIntegration"]
