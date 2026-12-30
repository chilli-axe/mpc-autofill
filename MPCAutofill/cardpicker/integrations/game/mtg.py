import concurrent.futures
import gzip
import logging
import re
import shutil
import time
import uuid
from collections import deque
from html import unescape
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Type
from urllib.parse import parse_qs, urlparse

import enlighten
import imagehash
import ratelimit
import requests
from PIL import Image
from pydantic import BaseModel, ValidationError

from django.conf import settings

from cardpicker.integrations.game.base import GameIntegration, ImportSite
from cardpicker.models import (
    CanonicalArtist,
    CanonicalCard,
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


class CardRow(BaseModel):
    id: uuid.UUID
    oracle_id: uuid.UUID | None = None
    name: str
    set: str
    collector_number: str
    artist: str
    image_uris: ImageURIs | None = None
    layout: str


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
    def compute_image_hash(card: CanonicalCard) -> None:
        try:
            response = requests.get(card.small_thumbnail_url, stream=True, headers=Scryfall.get_headers())
            with Image.open(response.raw) as image:
                card.image_hash = twos_complement(str(imagehash.phash(image)), 64)
        except Exception as e:
            print(f"encountered exception while computing image hash: {e}")

    @classmethod
    def get_canonical_cards_and_artists(
        cls,
        default_cards_path: Path | None = None,
        oracle_cards_path: Path | None = None,
        hash_thumbnails: bool = False,
    ) -> tuple[list[CanonicalCard], list[CanonicalArtist]]:
        artists_by_name: dict[str, CanonicalArtist] = {artist.name: artist for artist in CanonicalArtist.objects.all()}
        expansions_by_code: dict[str, CanonicalExpansion] = {
            expansion.code: expansion for expansion in CanonicalExpansion.objects.all()
        }
        new_cards_by_identifier: dict[uuid.UUID, CanonicalCard] = {}
        existing_card_identifiers = set(CanonicalCard.objects.values_list("identifier", flat=True))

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
            assert response.status_code == 200
            validated_response = BulkDataResponse.model_validate_json(response.text)
            default_cards = [entry for entry in validated_response.data if entry.type == "default_cards"].pop()
            oracle_cards = [entry for entry in validated_response.data if entry.type == "oracle_cards"].pop()
            assert default_cards is not None
            assert oracle_cards is not None
            return BulkDataURLs(
                default_cards=default_cards.jsonl_download_uri,
                oracle_cards=oracle_cards.jsonl_download_uri,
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

        def row_to_canonical_card(row: CardRow) -> CanonicalCard | None:
            try:
                if row.layout == "art_series" or row.oracle_id is None:
                    return None

                if row.set not in expansions_by_code:
                    logger.warning("Skipping card %r: no expansion found with set code %r", row.name, row.set)
                    return None

                artist_name = row.artist
                if artist_name not in artists_by_name.keys():
                    artists_by_name[artist_name] = CanonicalArtist(name=artist_name)

                return CanonicalCard(
                    identifier=row.id,
                    canonical_id=row.oracle_id,
                    name=row.name,
                    expansion=expansions_by_code[row.set],
                    artist=artists_by_name[artist_name],
                    collector_number=row.collector_number,
                    is_default=False,
                    image_hash=0,
                    small_thumbnail_url=row.image_uris.small if row.image_uris else "",
                    medium_thumbnail_url=row.image_uris.normal if row.image_uris else "",
                )
            except Exception as e:
                print(f"encountered exception in CanonicalCard transformation: {e}")
                return None

        def process_row(
            row: CardRow, pool: concurrent.futures.ThreadPoolExecutor, mark_existing_as_default: bool
        ) -> concurrent.futures.Future[None] | None:
            if mark_existing_as_default and row.id in new_cards_by_identifier.keys():
                new_cards_by_identifier[row.id].is_default = True
            elif row.id not in existing_card_identifiers:
                card = row_to_canonical_card(row)
                if card:
                    new_cards_by_identifier[row.id] = card
                    if card.small_thumbnail_url and hash_thumbnails:
                        return pool.submit(cls.compute_image_hash, card)
            return None

        def process_file(path: Path, counter: enlighten.Counter, mark_existing_as_default: bool) -> None:
            pending: deque[concurrent.futures.Future[None]] = deque()
            with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
                with open(path, "rb") as f:
                    for line in f:
                        line = line.rstrip(b"\n")
                        if line in [b"[", b"]"]:
                            continue
                        decoded_line = line.decode("utf-8").rstrip(",")
                        try:
                            row = CardRow.model_validate_json(decoded_line)
                            future = process_row(row, pool, mark_existing_as_default=mark_existing_as_default)
                            if future is not None:
                                pending.append(future)
                                if len(pending) == 20:
                                    pending.popleft().result()
                            counter.update()
                        except ValidationError:
                            print(f"failed to validate line: {decoded_line}")
                for future in pending:
                    future.result()

        @section_timer(name="process default cards")
        def process_default_cards() -> None:
            process_file(default_cards_path, default_cards_counter, mark_existing_as_default=False)

        @section_timer("process oracle cards")
        def process_oracle_cards() -> None:
            process_file(oracle_cards_path, oracle_cards_counter, mark_existing_as_default=True)

        if not skip_fetch:
            bulk_data_urls = get_bulk_data_urls()
            cache_default_cards(bulk_data_urls.default_cards)
            cache_oracle_cards(bulk_data_urls.oracle_cards)
        process_default_cards()
        process_oracle_cards()

        return list(new_cards_by_identifier.values()), list(artists_by_name.values())

    @classmethod
    def get_canonical_expansions(cls) -> list[CanonicalExpansion]:
        response = requests.get("https://api.scryfall.com/sets", headers=Scryfall.get_headers())
        assert response.status_code == 200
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
