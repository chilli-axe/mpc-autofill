import gzip
import io
import json
import logging
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from threading import Barrier
from typing import Any
from unittest.mock import Mock, patch

import imagehash
import pytest
import requests_mock
from PIL import Image

from django.conf import settings as conf_settings
from django.core.management import call_command
from django.db import IntegrityError

from cardpicker.integrations.game.mtg import Moxfield, MTGIntegration
from cardpicker.integrations.integrations import get_configured_game_integration
from cardpicker.models import CanonicalCard, CanonicalCardFace, CanonicalExpansion
from cardpicker.schema_types import Game
from cardpicker.tests.factories import (
    CanonicalArtistFactory,
    CanonicalCardFactory,
    CanonicalExpansionFactory,
    CardFactory,
)
from cardpicker.utils import twos_complement


def _make_test_image_for_phash() -> tuple[bytes, int]:
    img = Image.new("RGB", (100, 140))
    pixels = img.load()
    for x in range(100):
        for y in range(140):
            pixels[x, y] = (x * 2 % 256, y % 256, 64)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    img_bytes = buf.getvalue()
    img_hash = twos_complement(str(imagehash.phash(Image.open(io.BytesIO(img_bytes)))), 64)
    return img_bytes, img_hash


_TEST_IMAGE_BYTES, _TEST_IMAGE_HASH = _make_test_image_for_phash()
_TEST_IMAGE_URL = "http://test.example.com/card.jpg"


class TestGetIntegration:
    @pytest.mark.parametrize("environment_variable, integration_class", [(Game.MTG.value, MTGIntegration)])
    def test_get_integration(self, db, environment_variable, integration_class, settings):
        settings.GAME = environment_variable
        assert get_configured_game_integration() == integration_class


class TestMTGIntegration:
    # region constants

    class Decks(Enum):
        # all of these decks have 4x brainstorm, 3x past in flames, and 1x delver of secrets // insectile aberration
        AETHERHUB = "https://aetherhub.com/Deck/test-796905"
        AETHERHUB_WITH_WWW = "https://www.aetherhub.com/Deck/test-796905"
        ARCHIDEKT = "https://archidekt.com/decks/3380653"
        ARCHIDEKT_WITH_WWW = "https://www.archidekt.com/decks/3380653"
        ARCHIDEKT_WITH_HASH = "https://archidekt.com/decks/3380653#test"
        ARCHIDEKT_WITH_SLASH = "https://archidekt.com/decks/3380653/test"
        CUBECOBRA = "https://cubecobra.com/cube/overview/2fj4"
        CUBECOBRA_WITH_WWW = "https://www.cubecobra.com/cube/overview/2fj4"
        DECKSTATS = "https://deckstats.net/decks/216625/2754468-test"
        DECKSTATS_WITH_WWW = "https://www.deckstats.net/decks/216625/2754468-test"
        # MAGICVILLE = "https://magic-ville.com/fr/decks/showdeck?ref=948045"
        # MAGICVILLE_WITH_WWW = "https://www.magic-ville.com/fr/decks/showdeck?ref=948045"
        MOXFIELD = "https://www.moxfield.com/decks/D42-or9pCk-uMi4XzRDziQ"
        MOXFIELD_WITHOUT_WWW = "https://moxfield.com/decks/D42-or9pCk-uMi4XzRDziQ"
        # MTGGOLDFISH = "https://www.mtggoldfish.com/deck/5149750"
        # MTGGOLDFISH_WITHOUT_WWW = "https://mtggoldfish.com/deck/5149750"
        SCRYFALL = "https://scryfall.com/@mpcautofill/decks/71bb2d40-c922-4a01-a63e-7ba2dde29a5c"
        SCRYFALL_WITH_WWW = "https://www.scryfall.com/@mpcautofill/decks/71bb2d40-c922-4a01-a63e-7ba2dde29a5c"
        TAPPEDOUT = "https://tappedout.net/mtg-decks/09-10-22-DoY-test"
        TAPPEDOUT_WITH_WWW = "https://www.tappedout.net/mtg-decks/09-10-22-DoY-test"

    # endregion

    # region fixtures

    @pytest.fixture()
    def moxfield_secret_setter(self):
        def _callable(moxfield_secret: str | None):
            conf_settings.MOXFIELD_SECRET = moxfield_secret

        old_secret = conf_settings.MOXFIELD_SECRET
        yield _callable
        conf_settings.MOXFIELD_SECRET = old_secret

    # endregion

    # region tests

    def test_get_double_faced_card_pairs(self):
        assert len(MTGIntegration.get_double_faced_card_pairs()) > 0

    def test_get_meld_pairs(self):
        assert len(MTGIntegration.get_meld_pairs()) > 0

    @pytest.mark.parametrize("url", [item.value for item in Decks], ids=[item.name.lower() for item in Decks])
    def test_valid_url(self, client, django_settings, snapshot, url: str):
        decklist = MTGIntegration.query_import_site(url)
        assert decklist
        assert Counter(decklist.splitlines()) == snapshot

    def test_aetherhub_numbered_title(self):
        with requests_mock.Mocker() as mock:
            mock.get(
                "https://aetherhub.com/Deck/Embedded/test-796905",
                text=(
                    '<a href="/Deck/test-796905">4 Colour Deck</a>' '<a href="#">1 Urza&#x27;s Saga<span></span></a>'
                ),
            )
            assert MTGIntegration.query_import_site(self.Decks.AETHERHUB.value) == "1 Urza's Saga"

    def test_deckstats_sections_and_sideboard(self):
        with requests_mock.Mocker() as mock:
            mock.get(
                "https://deckstats.net/api.php",
                json={
                    "sections": [
                        {"cards": [{"amount": 4, "name": "Brainstorm"}]},
                        {"cards": [{"amount": 3, "name": "Past in Flames"}]},
                    ],
                    "sideboard": [{"amount": 1, "name": "Delver of Secrets"}],
                },
            )
            decklist = MTGIntegration.query_import_site(self.Decks.DECKSTATS.value)
            assert decklist == "4 Brainstorm\n3 Past in Flames\n1 Delver of Secrets"

    def test_manastack(self):
        with requests_mock.Mocker() as mock:
            mock.get(
                "https://manastack.com/api/deck/list?slug=test-426",
                json={
                    "list": {
                        "commander": [{"count": 1, "card": {"name": "Aminatou, Veil Piercer"}}],
                        "cards": [{"count": 4, "card": {"name": "Brainstorm"}}],
                    }
                },
            )
            decklist = MTGIntegration.query_import_site("https://manastack.com/deck/test-426/")
            assert decklist == "1 Aminatou, Veil Piercer\n4 Brainstorm"

    @pytest.mark.parametrize(
        "moxfield_secret, is_moxfield_enabled",
        [
            (None, False),
            ("", False),
            ("lorem ipsum", True),
        ],
    )
    def test_moxfield_enabled(self, moxfield_secret_setter, moxfield_secret, is_moxfield_enabled):
        moxfield_secret_setter(moxfield_secret)
        import_sites = MTGIntegration.get_import_sites()
        if is_moxfield_enabled:
            assert Moxfield in import_sites
        else:
            assert Moxfield not in import_sites

    def test_moxfield_rate_limit(self, monkeypatch):
        with requests_mock.Mocker() as mock:
            mock.get("https://api.moxfield.com/v2/decks/all/D42-or9pCk-uMi4XzRDziQ", json={})

            with ThreadPoolExecutor(max_workers=3) as pool:
                t0 = time.time()
                pool.map(lambda _: [Moxfield.retrieve_card_list(self.Decks.MOXFIELD.value) for _ in range(2)], range(3))
            t1 = time.time()
            t = t1 - t0
            assert t > 5  # one second between calls

    @dataclass
    class TestCard:
        identifier: uuid.UUID
        name: str
        is_default: bool
        artist: str
        image_hash: int | None = None

    @dataclass
    class TestArtist:
        name: str

    class TestUUIDs:
        UUID_1 = uuid.UUID("a5750af9-5f0b-4662-baaf-55186f16e6cc")
        UUID_2 = uuid.UUID("ebf975f5-e439-4502-be21-8d0b7a6c79b7")
        UUID_3 = uuid.UUID("12345678-1234-1234-1234-123456789abc")

    _IMAGE_URIS_EMPTY: dict[str, str] = {
        "small": "",
        "normal": "",
        "large": "",
        "png": "",
        "art_crop": "",
        "border_crop": "",
    }

    _SWAMP_RECORD = {
        "id": str(TestUUIDs.UUID_1),
        "oracle_id": "b34bb2dc-c1af-4d77-b0b3-a0fb342a5fc6",
        "name": "swamp",
        "set": "lea",
        "collector_number": "001",
        "artist": "john avon",
        "image_uris": _IMAGE_URIS_EMPTY,
        "layout": "normal",
    }
    _FOREST_RECORD = {
        "id": str(TestUUIDs.UUID_2),
        "oracle_id": "44623693-51d6-49ad-8cd7-140505caf02f",
        "name": "forest",
        "set": "lea",
        "collector_number": "002",
        "artist": "wayne reynolds",
        "image_uris": _IMAGE_URIS_EMPTY,
        "layout": "normal",
    }
    _MOUNTAIN_RECORD = {
        "id": str(TestUUIDs.UUID_3),
        "oracle_id": "8ae3562f-28b7-4462-96ed-be0cf7052ccc",
        "name": "mountain",
        "set": "lea",
        "collector_number": "003",
        "artist": "ron spears",
        "image_uris": _IMAGE_URIS_EMPTY,
        "layout": "normal",
    }
    _ART_SERIES_RECORD = {
        "id": str(TestUUIDs.UUID_1),
        "oracle_id": "b34bb2dc-c1af-4d77-b0b3-a0fb342a5fc6",
        "name": "swamp art series",
        "set": "lea",
        "collector_number": "001",
        "artist": "john avon",
        "image_uris": _IMAGE_URIS_EMPTY,
        "layout": "art_series",
    }
    _SWAMP_WITH_IMAGE_URL_RECORD = {
        **_SWAMP_RECORD,
        "image_uris": {**_IMAGE_URIS_EMPTY, "small": _TEST_IMAGE_URL},
    }
    _FOREST_WITH_NEW_ARTIST_RECORD = {**_FOREST_RECORD, "artist": "new artist not in db"}
    _SWAMP_MISSING_EXPANSION_RECORD = {**_SWAMP_RECORD, "set": "xyz"}

    def test_concurrent_image_hashes(self, db, tmp_path):
        CanonicalExpansionFactory(code="lea")
        forest = {
            **self._FOREST_RECORD,
            "artist": self._SWAMP_RECORD["artist"],
            "image_uris": {**self._IMAGE_URIS_EMPTY, "small": "http://test.example.com/forest.jpg"},
        }
        default_path = tmp_path / "default.jsonl"
        oracle_path = tmp_path / "oracle.jsonl"
        default_path.write_text(json.dumps(self._SWAMP_WITH_IMAGE_URL_RECORD) + "\n" + json.dumps(forest))
        oracle_path.write_text(json.dumps(forest))
        downloads = Barrier(2, timeout=5)

        def download(url, **kwargs):
            downloads.wait()
            if url != _TEST_IMAGE_URL:
                raise ConnectionError
            return Mock(content=_TEST_IMAGE_BYTES)

        with patch("cardpicker.integrations.game.mtg.requests.get", side_effect=download) as get:
            data = MTGIntegration.get_canonical_cards_and_artists(default_path, oracle_path, hash_thumbnails=True)

        assert get.call_count == 2
        assert data.new_cards[0].artist is data.new_cards[1].artist
        assert data.default_identifiers == {self.TestUUIDs.UUID_2}
        assert [(face.name, face.image_hash) for face in data.faces] == [("swamp", _TEST_IMAGE_HASH), ("forest", 0)]

    @pytest.mark.parametrize(
        "old_code, old_name",
        [
            pytest.param("punk", "Black Lotus Unknown Planechase", id="reassigned code"),
            pytest.param("ounk", "Prismatic Pride", id="reassigned name"),
        ],
    )
    def test_import_reassigned_expansion_field(self, transactional_db, old_code, old_name):
        original = CanonicalExpansionFactory(code=old_code, name=old_name)
        updated = CanonicalExpansionFactory.build(
            identifier=original.identifier, code="ounk", name="Black Lotus Unknown Planechase"
        )
        new = CanonicalExpansionFactory.build(code="punk", name="Prismatic Pride")

        with patch.object(MTGIntegration, "get_canonical_expansions", return_value=[new, updated]):
            MTGIntegration.import_canonical_expansions()

        original.refresh_from_db()
        assert (original.code, original.name) == ("ounk", "Black Lotus Unknown Planechase")
        created = CanonicalExpansion.objects.get(identifier=new.identifier)
        assert (created.code, created.name) == ("punk", "Prismatic Pride")

    @pytest.mark.parametrize("field", ["code", "name"])
    def test_import_rejects_duplicate_expansion_field(self, transactional_db, field):
        original = CanonicalExpansionFactory()
        duplicate = CanonicalExpansionFactory.build(**{field: getattr(original, field)})

        with patch.object(MTGIntegration, "get_canonical_expansions", return_value=[original, duplicate]):
            with pytest.raises(IntegrityError, match=f"canonical_expansion_unique_{field}"):
                MTGIntegration.import_canonical_expansions()

        assert not CanonicalExpansion.objects.filter(identifier=duplicate.identifier).exists()

    @pytest.mark.parametrize("args", [[], ["--hash-thumbnails"]])
    def test_import_scryfall_jsonl(self, db, settings, tmp_path, args):
        settings.BASE_DIR = tmp_path
        settings.GAME = Game.MTG.value
        swamp = json.dumps(self._SWAMP_WITH_IMAGE_URL_RECORD)
        forest = json.dumps(self._FOREST_RECORD)
        default_url = "https://data.scryfall.io/default.jsonl.gz"
        oracle_url = "https://data.scryfall.io/oracle.jsonl.gz"

        with requests_mock.Mocker() as mock:
            mock.get(
                "https://api.scryfall.com/bulk-data",
                json={
                    "data": [
                        {"type": "oracle_cards", "jsonl_download_uri": oracle_url},
                        {"type": "default_cards", "jsonl_download_uri": default_url},
                    ]
                },
            )
            mock.get(default_url, content=gzip.compress(f"{swamp}\n{forest}\n".encode()))
            mock.get(oracle_url, content=gzip.compress(f"{forest}\n".encode()))
            mock.get(
                "https://api.scryfall.com/sets",
                json={"data": [{"id": str(uuid.uuid4()), "code": "lea", "name": "Alpha"}]},
            )
            thumbnail = mock.get(_TEST_IMAGE_URL, content=_TEST_IMAGE_BYTES)
            call_command("import_canonical_card_data", *args)

            assert thumbnail.call_count == (1 if args else 0)
            face = CanonicalCardFace.objects.get(name="swamp")
            assert face.small_thumbnail_url == _TEST_IMAGE_URL
            assert face.image_hash == (_TEST_IMAGE_HASH if args else 0)

            call_command("import_canonical_card_data", "--hash-thumbnails")
            face.refresh_from_db()
            assert face.image_hash == _TEST_IMAGE_HASH
            assert thumbnail.call_count == 1

        assert dict(CanonicalCardFace.objects.values_list("name", "canonical_card__is_default")) == {
            "swamp": False,
            "forest": True,
        }

    def test_default_printing_changes(self, db, tmp_path):
        CanonicalExpansionFactory(code="lea")
        original = self._SWAMP_RECORD
        reprint = {**original, "id": str(self.TestUUIDs.UUID_2), "collector_number": "002"}
        cards = tmp_path / "cards.jsonl"
        oracle = tmp_path / "oracle.jsonl"
        cards.write_text(json.dumps(original))
        MTGIntegration.import_canonical_cards_and_artists(cards, cards)

        cards.write_text(self.get_scryfall_data_file([original, reprint]))
        oracle.write_text(json.dumps(reprint))
        MTGIntegration.import_canonical_cards_and_artists(cards, oracle)
        assert CanonicalCard.objects.get(is_default=True).identifier == self.TestUUIDs.UUID_2

        oracle.write_text(json.dumps(original))
        MTGIntegration.import_canonical_cards_and_artists(cards, oracle)
        assert CanonicalCard.objects.get(is_default=True).identifier == self.TestUUIDs.UUID_1

        oracle.write_text("")
        MTGIntegration.import_canonical_cards_and_artists(cards, oracle)
        assert not CanonicalCard.objects.filter(is_default=True).exists()

    @pytest.mark.parametrize("same_oracle", [True, False])
    def test_import_reused_collector_number(self, db, tmp_path, same_oracle):
        CanonicalExpansionFactory(code="lea")
        path = tmp_path / "cards.jsonl"
        path.write_text(json.dumps(self._SWAMP_RECORD))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        original = CanonicalCard.objects.get()
        linked = CardFactory(canonical_card=original, inferred_canonical_card=original)
        replacement = {
            **(self._SWAMP_RECORD if same_oracle else self._FOREST_RECORD),
            "id": str(self.TestUUIDs.UUID_2),
            "collector_number": self._SWAMP_RECORD["collector_number"],
        }
        path.write_text(json.dumps(replacement))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        printing = CanonicalCard.objects.get()
        linked.refresh_from_db()
        expected = printing if same_oracle else None
        assert linked.canonical_card == expected
        assert linked.inferred_canonical_card == expected
        assert printing.identifier == self.TestUUIDs.UUID_2
        assert printing.is_default
        assert printing.name == replacement["name"]

    def test_import_swapped_collector_numbers(self, transactional_db, tmp_path):
        CanonicalExpansionFactory(code="lea")
        path = tmp_path / "cards.jsonl"
        path.write_text(self.get_scryfall_data_file([self._SWAMP_RECORD, self._FOREST_RECORD]))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        swamp = CanonicalCard.objects.get(identifier=self.TestUUIDs.UUID_1)
        swamp.faces.create(position=1, name="obsolete")
        swamp.faces.update(image_hash=123)
        records = [
            {**self._SWAMP_WITH_IMAGE_URL_RECORD, "collector_number": "002", "artist": "new", "name": "Swamp"},
            {**self._FOREST_RECORD, "collector_number": "001"},
        ]
        path.write_text(self.get_scryfall_data_file(records))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        swamp.refresh_from_db()
        assert swamp.collector_number == "002"
        assert swamp.artist.name == "new"
        assert swamp.name == "Swamp"
        assert swamp.faces.get().image_hash == 0
        assert CanonicalCard.objects.get(identifier=self.TestUUIDs.UUID_2).collector_number == "001"

    def test_import_duplicate_collector_number_rolls_back(self, transactional_db, tmp_path):
        CanonicalExpansionFactory(code="lea")
        path = tmp_path / "cards.jsonl"
        path.write_text(json.dumps(self._SWAMP_RECORD))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        original = CanonicalCard.objects.get()
        duplicate = {**self._FOREST_RECORD, "collector_number": self._SWAMP_RECORD["collector_number"]}
        path.write_text(self.get_scryfall_data_file([self._SWAMP_RECORD, duplicate]))
        with pytest.raises(IntegrityError, match="canonicalcard_unique_expansion_collector_number"):
            MTGIntegration.import_canonical_cards_and_artists(path, path)
        assert CanonicalCard.objects.get() == original
        original.refresh_from_db()
        assert original.is_default

    def test_import_empty_snapshot(self, db, tmp_path):
        original = CanonicalCardFactory(is_default=True)
        path = tmp_path / "cards.jsonl"
        path.touch()
        with pytest.raises(ValueError, match="incomplete"):
            MTGIntegration.import_canonical_cards_and_artists(path, path)
        original.refresh_from_db()
        assert original.is_default

    def test_double_faced_import_and_repair(self, db, tmp_path):
        CanonicalExpansionFactory(code="dka")
        names = ["Huntmaster of the Fells", "Ravager of the Fells"]
        urls = ["https://example.com/front.jpg", "https://example.com/back.jpg"]
        record = {
            "id": "aae6fb12-b252-453b-bca7-1ea2a0d6c8dc",
            "oracle_id": "582328cd-660d-47a4-bb23-e91e80b9a907",
            "artist": "Chris Rahn",
            "layout": "transform",
            "name": " // ".join(names),
            "set": "dka",
            "collector_number": "140",
            "image_uris": None,
            "card_faces": [
                {
                    "object": "card_face",
                    "name": name,
                    "image_uris": {**self._IMAGE_URIS_EMPTY, "small": url, "normal": url},
                }
                for name, url in zip(names, urls)
            ],
        }
        path = tmp_path / "cards.jsonl"
        path.write_text(json.dumps(record))

        with requests_mock.Mocker() as mock:
            for url in urls:
                mock.get(url, content=_TEST_IMAGE_BYTES)
            MTGIntegration.import_canonical_cards_and_artists(path, path, hash_thumbnails=True)
            printing = CanonicalCard.objects.get()
            assert printing.is_default
            assert list(printing.faces.values_list("searchq", flat=True)) == [name.lower() for name in names]
            assert list(printing.faces.values_list("name", "small_thumbnail_url", "image_hash")) == [
                (name, url, _TEST_IMAGE_HASH) for name, url in zip(names, urls)
            ]
            printing.faces.all().delete()
            MTGIntegration.import_canonical_cards_and_artists(path, path)
            assert list(printing.faces.values_list("name", flat=True)) == names

            front, back = printing.faces.all()
            printing.faces.filter(pk=front.pk).update(image_hash=123)
            printing.faces.filter(pk=back.pk).update(small_thumbnail_url="", medium_thumbnail_url="")
            MTGIntegration.import_canonical_cards_and_artists(path, path, hash_thumbnails=True)
            assert list(printing.faces.values_list("pk", "medium_thumbnail_url", "image_hash")) == [
                (front.pk, urls[0], 123),
                (back.pk, urls[1], _TEST_IMAGE_HASH),
            ]
            assert mock.call_count == 3

    def test_shared_image_and_invalid_faces(self, db, tmp_path, caplog):
        CanonicalExpansionFactory(code="lea")
        faces = [{"object": "card_face", "name": name} for name in ("Fire", "Ice")]
        split = {**self._SWAMP_WITH_IMAGE_URL_RECORD, "name": "Fire // Ice", "layout": "split", "card_faces": faces}
        invalid = {**self._FOREST_RECORD, "card_faces": faces, "image_uris": None}
        path = tmp_path / "cards.jsonl"
        path.write_text(json.dumps(invalid) + "\n" + json.dumps(split))

        MTGIntegration.import_canonical_cards_and_artists(path, path)
        assert str(invalid["id"]) in caplog.text
        [face] = CanonicalCard.objects.get().faces.all()
        assert face.name == split["name"]
        assert face.small_thumbnail_url == _TEST_IMAGE_URL

    def test_retry_failed_thumbnail_hash(self, db, tmp_path):
        CanonicalExpansionFactory(code="lea")
        path = tmp_path / "cards.jsonl"
        path.write_text(json.dumps(self._SWAMP_WITH_IMAGE_URL_RECORD))
        MTGIntegration.import_canonical_cards_and_artists(path, path)
        face = CanonicalCardFace.objects.get()

        with requests_mock.Mocker() as mock:
            thumbnail = mock.get(_TEST_IMAGE_URL, [{"status_code": 503}, {"content": _TEST_IMAGE_BYTES}])
            assert thumbnail.call_count == 0

            MTGIntegration.import_canonical_cards_and_artists(path, path, hash_thumbnails=True)
            face.refresh_from_db()
            assert face.image_hash == 0

            MTGIntegration.import_canonical_cards_and_artists(path, path, hash_thumbnails=True)
            face.refresh_from_db()
            assert face.image_hash == _TEST_IMAGE_HASH
            assert thumbnail.call_count == 2

    def get_scryfall_data_file(self, records: list[dict[str, Any]]) -> str:
        return "[\n" + "\n".join(json.dumps(record) + "," for record in records) + "\n]"

    @pytest.mark.parametrize(
        "existing_artists, existing_cards, default_cards_records, oracle_cards_records, expected_cards, mock_image_url, expected_log_messages",
        [
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [_SWAMP_RECORD, _FOREST_RECORD, _MOUNTAIN_RECORD],
                [],
                # expected state
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "wayne reynolds"),
                    TestCard(TestUUIDs.UUID_3, "mountain", False, "ron spears"),
                ],
                None,
                [],
                id="import three cards into empty db",
            ),
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [_SWAMP_RECORD, _FOREST_RECORD],
                [_SWAMP_RECORD],
                # expected state
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", True, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "wayne reynolds"),
                ],
                None,
                [],
                id="card in oracle_cards dataset is marked with is_default=True",
            ),
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [],
                [_SWAMP_RECORD],
                # expected state
                [TestCard(TestUUIDs.UUID_1, "swamp", True, "john avon")],
                None,
                [],
                id="card only present in oracle_cards is added as default",
            ),
            pytest.param(
                # existing DB state
                [TestArtist(name="john avon")],
                [TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon")],
                # incoming data
                [_SWAMP_RECORD, _FOREST_RECORD],
                [],
                # expected state
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "wayne reynolds"),
                ],
                None,
                [],
                id="card A exists in db, import cards A and B, B should be added and A left as-is",
            ),
            pytest.param(
                # existing DB state
                [TestArtist(name="john avon"), TestArtist(name="wayne reynolds")],
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "wayne reynolds"),
                ],
                # incoming data
                [_SWAMP_RECORD, _FOREST_RECORD],
                [],
                # expected state
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "wayne reynolds"),
                ],
                None,
                [],
                id="no op if all cards present",
            ),
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [_SWAMP_WITH_IMAGE_URL_RECORD],
                [],
                # expected state
                [TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon", image_hash=_TEST_IMAGE_HASH)],
                _TEST_IMAGE_URL,
                [],
                id="image phash computed",
            ),
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [_ART_SERIES_RECORD],
                [],
                # expected state
                [],
                None,
                [],
                id="art series card skipped",
            ),
            pytest.param(
                [],
                [],
                [{**_SWAMP_RECORD, "oracle_id": None}],
                [],
                [],
                None,
                [],
                id="printing without an Oracle ID is skipped",
            ),
            pytest.param(
                # existing DB state
                [TestArtist(name="john avon")],
                [],
                # incoming data
                [_SWAMP_RECORD, _FOREST_WITH_NEW_ARTIST_RECORD],
                [],
                # expected state
                [
                    TestCard(TestUUIDs.UUID_1, "swamp", False, "john avon"),
                    TestCard(TestUUIDs.UUID_2, "forest", False, "new artist not in db"),
                ],
                None,
                [],
                id="new artist created",
            ),
            pytest.param(
                # existing DB state
                [],
                [],
                # incoming data
                [_SWAMP_MISSING_EXPANSION_RECORD],
                [],
                # expected state
                [],
                None,
                ["xyz"],
                id="card with an expansion code not in db is skipped",
            ),
        ],
    )
    def test_import_canonical_cards_and_artists(
        self,
        django_settings,
        tmp_path: Path,
        caplog,
        existing_artists: list,
        existing_cards: list,
        default_cards_records: list[dict],
        oracle_cards_records: list[dict],
        expected_cards: list,
        mock_image_url: str | None,
        expected_log_messages: list[str],
    ):
        # arrange
        caplog.set_level(logging.WARNING, logger="cardpicker.integrations.game.mtg")
        expansion = CanonicalExpansionFactory(code="lea")
        artists_in_db = {artist.name: CanonicalArtistFactory(name=artist.name) for artist in existing_artists}
        for card in existing_cards:
            CanonicalCardFactory(
                identifier=card.identifier,
                front__name=card.name,
                is_default=card.is_default,
                artist=artists_in_db[card.artist],
                expansion=expansion,
            )
        default_path = tmp_path / "default_cards.json"
        oracle_path = tmp_path / "oracle_cards.json"
        default_path.write_text(self.get_scryfall_data_file(default_cards_records))
        oracle_path.write_text(self.get_scryfall_data_file(oracle_cards_records))

        # act
        image_mock_ctx = (
            patch(
                "cardpicker.integrations.game.mtg.requests.get",
                return_value=Mock(content=_TEST_IMAGE_BYTES),
            )
            if mock_image_url is not None
            else nullcontext()
        )
        with image_mock_ctx:
            MTGIntegration.import_canonical_cards_and_artists(
                default_cards_path=default_path,
                oracle_cards_path=oracle_path,
                hash_thumbnails=True,
            )

        # assert
        assert CanonicalCard.objects.count() == len(expected_cards)
        for expected_card in expected_cards:
            db_card = CanonicalCard.objects.get(identifier=expected_card.identifier)
            assert db_card.name == expected_card.name
            assert db_card.is_default == expected_card.is_default
            assert db_card.artist.name == expected_card.artist
            if expected_card.image_hash is not None:
                assert db_card.faces.get().image_hash == expected_card.image_hash
        for msg in expected_log_messages:
            assert msg in caplog.text

    # endregion
