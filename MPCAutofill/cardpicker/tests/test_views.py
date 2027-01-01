import datetime as dt
from collections import Counter
from copy import deepcopy

import freezegun
import pytest
from requests import Response
from syrupy import SnapshotAssertion

from django.db import OperationalError
from django.urls import reverse

from cardpicker import views
from cardpicker.models import CanonicalArtist, Card, DownloadCount, Tag
from cardpicker.schema_types import SortBy
from cardpicker.tests.constants import Cards, DummyImportSite, Sources
from cardpicker.tests.factories import CanonicalCardFactory, CardFactory, SourceFactory


def snapshot_response(response: Response, snapshot: SnapshotAssertion):
    try:
        assert {"status_code": response.status_code, "json": response.json()} == snapshot
    except ValueError:  # non-json response
        assert {"status_code": response.status_code, "content": response.content} == snapshot


BASE_SEARCH_SETTINGS = {
    "searchTypeSettings": {"fuzzySearch": False, "filterCardbacks": False},
    "sourceSettings": {"sources": [[Sources.EXAMPLE_DRIVE_1.value.pk, True], [Sources.EXAMPLE_DRIVE_2.value.pk, True]]},
    "filterSettings": {
        "minimumDPI": 0,
        "maximumDPI": 1500,
        "maximumSize": 30,
        "languages": [],
        "includesTags": [],
        "excludesTags": [],
    },
}


class TestCardNameMatching:
    @pytest.mark.parametrize(
        "query, fuzzy, matches",
        [
            ("AEther Gust", False, True),
            ("gust aether", True, True),
            ("gust aether", False, False),
            ("aether missing", True, False),
            ("aeth", True, False),
        ],
    )
    def test_name_matching(self, client, django_settings, example_drive_1, query, fuzzy, matches):
        card = CardFactory(source=example_drive_1, name="Æther Gust")
        settings = deepcopy(BASE_SEARCH_SETTINGS)
        settings["searchTypeSettings"]["fuzzySearch"] = fuzzy
        response = client.post(
            reverse(views.post_editor_search),
            {"searchSettings": settings, "queries": {"key": {"query": query, "cardType": "CARD"}}},
            content_type="application/json",
        )
        assert response.json()["results"]["key"] == ([card.identifier] if matches else [])


class TestPostEditorSearchResults:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, populated_database):
        pass

    def test_search_for_single_card(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.BRAINSTORM.value.identifier]

    def test_search_for_single_cardback(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.SIMPLE_LOTUS.value.name, "cardType": "CARDBACK"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.SIMPLE_LOTUS.value.identifier]

    def test_search_for_single_token(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.GOBLIN.value.name, "cardType": "TOKEN"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.GOBLIN.value.identifier]

    def test_complex_search(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD"},
                    "key2": {"query": Cards.ISLAND.value.name, "cardType": "CARD"},
                    "key3": {"query": Cards.SIMPLE_CUBE.value.name, "cardType": "CARDBACK"},
                    "key4": {"query": Cards.SIMPLE_LOTUS.value.name, "cardType": "CARDBACK"},
                    "key5": {"query": Cards.GOBLIN.value.name, "cardType": "TOKEN"},
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_priority_ordering_in_search_results(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.ISLAND.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        # `Island` should be before `Island (Classical)` due to priority being given to names with no parentheses
        assert response.json()["results"]["key1"] == [
            Cards.ISLAND.value.identifier,
            Cards.ISLAND_CLASSICAL.value.identifier,
        ]

    def test_search_for_card_with_versions_from_two_sources(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [
            Cards.PAST_IN_FLAMES_1.value.identifier,
            Cards.PAST_IN_FLAMES_2.value.identifier,
        ]

    def test_search_for_card_with_versions_from_two_sources_under_reversed_search_order(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_2.value.pk, True],
            [Sources.EXAMPLE_DRIVE_1.value.pk, True],
        ]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [
            Cards.PAST_IN_FLAMES_2.value.identifier,
            Cards.PAST_IN_FLAMES_1.value.identifier,
        ]

    def test_search_for_card_with_versions_from_two_sources_with_one_source_disabled(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_1.value.pk, True],
            [Sources.EXAMPLE_DRIVE_2.value.pk, False],
        ]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.PAST_IN_FLAMES_1.value.identifier]

    def test_search_for_card_with_versions_from_two_sources_with_all_sources_disabled(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_1.value.pk, False],
            [Sources.EXAMPLE_DRIVE_2.value.pk, False],
        ]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == []

    def test_fuzzy_search(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["fuzzySearch"] = True
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": "past in", "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [
            Cards.PAST_IN_FLAMES_1.value.identifier,
            Cards.PAST_IN_FLAMES_2.value.identifier,
        ]

    def test_minimum_dpi_yielding_no_search_results(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["minimumDPI"] = 400
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.SIMPLE_CUBE.value.name, "cardType": "CARDBACK"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == []

    def test_maximum_dpi_yielding_no_search_results(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["maximumDPI"] = 200
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.SIMPLE_CUBE.value.name, "cardType": "CARDBACK"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == []

    def test_minimum_dpi_yielding_fewer_search_results(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["minimumDPI"] = 600
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.PAST_IN_FLAMES_1.value.identifier]

    def test_maximum_size_yielding_fewer_search_results(self, client, snapshot):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["maximumSize"] = 4
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.PAST_IN_FLAMES_2.value.identifier]

    def test_get_one_row_filtered_one_language(self, client, snapshot, past_in_flames_1, past_in_flames_2):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["languages"] = ["EN"]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 1

    def test_get_multiple_rows_filtered_two_languages(self, client, snapshot, past_in_flames_1, past_in_flames_2):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["languages"] = ["EN", "DE"]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 2

    def test_get_one_row_filtered_includes_one_tag(
        self, client, snapshot, past_in_flames_1, past_in_flames_2, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [another_tag_in_data.name]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 1

    def test_get_one_row_filtered_excludes_one_tag(
        self, client, snapshot, past_in_flames_1, past_in_flames_2, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["excludesTags"] = [another_tag_in_data.name]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_2.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 1

    def test_get_multiple_rows_filtered_includes_one_tag(
        self, client, snapshot, past_in_flames_1, past_in_flames_2, tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 2

    def test_get_multiple_rows_filtered_includes_one_tag_and_excludes_another(
        self, client, snapshot, past_in_flames_1, past_in_flames_2, tag_in_data, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name]
        search_settings["filterSettings"]["excludesTags"] = [another_tag_in_data.name]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 1

    def test_get_multiple_rows_filtered_includes_two_tags(
        self, client, snapshot, past_in_flames_1, past_in_flames_2, tag_in_data, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name, another_tag_in_data.name]
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": search_settings,
                "queries": {"key1": {"query": Cards.PAST_IN_FLAMES_1.value.name, "cardType": "CARD"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["results"]["key1"]) == 2

    def test_filter_by_expansion_code(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD", "expansionCode": "ICE"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.BRAINSTORM.value.identifier]

    def test_filter_by_expansion_code_no_results(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD", "expansionCode": "ZZZ"}},
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == []

    def test_filter_by_collector_number(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD", "collectorNumber": "61"}
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.BRAINSTORM.value.identifier]

    def test_filter_by_collector_number_no_results(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD", "collectorNumber": "999"}
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == []

    def test_filter_by_expansion_code_and_collector_number(self, client, snapshot):
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {
                        "query": Cards.BRAINSTORM.value.name,
                        "cardType": "CARD",
                        "expansionCode": "ICE",
                        "collectorNumber": "61",
                    }
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert response.json()["results"]["key1"] == [Cards.BRAINSTORM.value.identifier]

    def test_page_equal_to_max_size(self, client, monkeypatch, snapshot):
        monkeypatch.setattr("cardpicker.views.EDITOR_SEARCH_MAX_QUERIES", 2)
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD"},
                    "key2": {"query": Cards.ISLAND.value.name, "cardType": "CARD"},
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_page_larger_than_max_size(self, client, monkeypatch, snapshot):
        monkeypatch.setattr("cardpicker.views.EDITOR_SEARCH_MAX_QUERIES", 2)
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "CARD"},
                    "key2": {"query": Cards.ISLAND.value.name, "cardType": "CARD"},
                    "key3": {"query": Cards.SIMPLE_CUBE.value.name, "cardType": "CARDBACK"},
                },
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    @pytest.mark.parametrize(
        "json_body",
        [
            {},
            ["test"],
            {"searchSettings": "test2", "queries": {"query_garbage": Cards.BRAINSTORM.value.name, "cardType": "CARD"}},
            {"garbage": "test", "searchSettings": BASE_SEARCH_SETTINGS},
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"query_garbage": Cards.BRAINSTORM.value.name, "cardType": "CARD"},
            },
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.BRAINSTORM.value.name, "cardType": "garbage"}},
            },
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {"key1": {"query": Cards.BRAINSTORM.value.name, "card_type_garbage": "CARD"}},
            },
        ],
        ids=[
            "empty json body",
            "gave it an array instead of an object",
            "search settings not specified",
            "queries not specified",
            "invalid query field name",
            "invalid card type",
            "invalid card type field name",
        ],
    )
    def test_response_to_malformed_json_body(self, client, snapshot, json_body):
        response = client.post(reverse(views.post_editor_search), json_body, content_type="application/json")
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    def test_get_request(self, client, django_settings, snapshot):
        response = client.get(reverse(views.post_editor_search))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestPostExploreSearchResults:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, populated_database):
        pass

    @pytest.mark.parametrize(
        "query, card_types, sort_by, expected_cards",
        [
            pytest.param(
                None,
                [],
                "dateCreatedDescending",
                [
                    Cards.BRAINSTORM.value,
                    Cards.DELVER_OF_SECRETS.value,
                    Cards.GOBLIN.value,
                    Cards.HUNTMASTER_OF_THE_FELLS.value,
                    Cards.INSECTILE_ABERRATION.value,
                    Cards.ISLAND_CLASSICAL.value,
                    Cards.ISLAND.value,
                    Cards.MOUNTAIN.value,
                    Cards.PAST_IN_FLAMES_2.value,
                    Cards.PAST_IN_FLAMES_1.value,
                    Cards.RAVAGER_OF_THE_FELLS.value,
                    Cards.SIMPLE_CUBE.value,
                    Cards.SIMPLE_LOTUS.value,
                ],
                id="no query + no filter to card type",
            ),
            pytest.param(
                None,
                ["CARD"],
                "dateCreatedDescending",
                [
                    Cards.BRAINSTORM.value,
                    Cards.DELVER_OF_SECRETS.value,
                    Cards.HUNTMASTER_OF_THE_FELLS.value,
                    Cards.INSECTILE_ABERRATION.value,
                    Cards.ISLAND_CLASSICAL.value,
                    Cards.ISLAND.value,
                    Cards.MOUNTAIN.value,
                    Cards.PAST_IN_FLAMES_2.value,
                    Cards.PAST_IN_FLAMES_1.value,
                    Cards.RAVAGER_OF_THE_FELLS.value,
                ],
                id="no query + filter to card",
            ),
            pytest.param(
                Cards.BRAINSTORM.value.name,
                ["CARD"],
                "dateCreatedDescending",
                [Cards.BRAINSTORM.value],
                id="query + filter to card",
            ),
            pytest.param(
                Cards.SIMPLE_LOTUS.value.name,
                ["CARDBACK"],
                "dateCreatedDescending",
                [Cards.SIMPLE_LOTUS.value],
                id="query + filter to cardback",
            ),
            pytest.param(
                Cards.GOBLIN.value.name,
                ["TOKEN"],
                "dateCreatedDescending",
                [Cards.GOBLIN.value],
                id="query + filter to token",
            ),
            pytest.param(
                None,
                ["CARDBACK", "TOKEN"],
                "nameAscending",
                [Cards.GOBLIN.value, Cards.SIMPLE_CUBE.value, Cards.SIMPLE_LOTUS.value],
                id="filter to cardback + token",
            ),
            pytest.param(
                None,
                ["CARDBACK"],
                "nameAscending",
                [Cards.SIMPLE_CUBE.value, Cards.SIMPLE_LOTUS.value],
                id="sort by name ascending",
            ),
            pytest.param(
                None,
                ["CARDBACK"],
                "nameDescending",
                [Cards.SIMPLE_LOTUS.value, Cards.SIMPLE_CUBE.value],
                id="sort by name descending",
            ),
            pytest.param(
                Cards.BRAINSTORM.value.name,
                ["CARD"],
                "popularityTodayDescending",
                [Cards.BRAINSTORM.value],
                id="sort by popularity today",
            ),
            pytest.param(
                Cards.BRAINSTORM.value.name,
                ["CARD"],
                "popularityWeekDescending",
                [Cards.BRAINSTORM.value],
                id="sort by popularity this week",
            ),
            pytest.param(
                Cards.BRAINSTORM.value.name,
                ["CARD"],
                "popularityMonthDescending",
                [Cards.BRAINSTORM.value],
                id="sort by popularity this month",
            ),
            pytest.param(
                Cards.BRAINSTORM.value.name,
                ["CARD"],
                "popularityAllTimeDescending",
                [Cards.BRAINSTORM.value],
                id="sort by popularity all time",
            ),
        ],
    )
    def test_explore_search(self, client, snapshot, query, card_types, sort_by, expected_cards):
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": query,
                "cardTypes": card_types,
                "sortBy": sort_by,
                "pageSize": 20,
                "pageStart": 0,
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        response_json = response.json()
        assert response_json["count"] == len(expected_cards)
        assert [item["identifier"] for item in response_json["cards"]] == [
            expected_card.identifier for expected_card in expected_cards
        ]

    @pytest.mark.parametrize(
        "page_start, page_size, expected_cards",
        [
            pytest.param(
                0,
                3,
                [Cards.BRAINSTORM.value, Cards.DELVER_OF_SECRETS.value, Cards.GOBLIN.value],
                id="first page",
            ),
            pytest.param(
                3,
                3,
                [Cards.HUNTMASTER_OF_THE_FELLS.value, Cards.INSECTILE_ABERRATION.value, Cards.ISLAND_CLASSICAL.value],
                id="second page",
            ),
            pytest.param(
                6,
                3,
                [Cards.ISLAND.value, Cards.MOUNTAIN.value, Cards.PAST_IN_FLAMES_2.value],
                id="third page",
            ),
            pytest.param(
                9,
                3,
                [Cards.PAST_IN_FLAMES_1.value, Cards.RAVAGER_OF_THE_FELLS.value, Cards.SIMPLE_CUBE.value],
                id="fourth page",
            ),
            pytest.param(
                12,
                3,
                [Cards.SIMPLE_LOTUS.value],
                id="fifth page",
            ),
            pytest.param(
                13,
                3,
                [],
                id="sixth? page - does not exist",
            ),
            pytest.param(
                100,
                3,
                [],
                id="page start 100 - greater than number of results",
            ),
        ],
    )
    def test_explore_search_pagination(self, client, monkeypatch, page_start, page_size, expected_cards):
        monkeypatch.setattr("cardpicker.views.EXPLORE_SEARCH_MAX_PAGE_SIZE", 3)
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": None,
                "cardTypes": [],
                "sortBy": "dateCreatedDescending",
                "pageSize": page_size,
                "pageStart": page_start,
            },
            content_type="application/json",
        )
        assert response.status_code == 200
        response_json = response.json()
        assert response_json["count"] == 13
        assert [item["identifier"] for item in response_json["cards"]] == [
            expected_card.identifier for expected_card in expected_cards
        ]

    @pytest.mark.parametrize("sort_by", ["nameAscending", "popularityAllTimeDescending"])
    @pytest.mark.parametrize("empty", [True, False])
    def test_explore_search_favorites(self, client, island, island_classical, sort_by, empty):
        favorites = [] if empty else [island.identifier]
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": "island",
                "cardTypes": ["CARD"],
                "sortBy": sort_by,
                "cardIdentifiers": favorites,
                "pageSize": 10,
                "pageStart": 0,
            },
            content_type="application/json",
        )
        assert response.json()["count"] == len(favorites)
        assert [row["identifier"] for row in response.json()["cards"]] == favorites

    @pytest.mark.parametrize(
        "page_start, page_size",
        [
            pytest.param(-1, 3, id="negative page start"),
            pytest.param(0, 0, id="page size zero"),
            pytest.param(0, -1, id="page size negative"),
            pytest.param(0, 4, id="page size greater than max page size"),
        ],
    )
    def test_explore_search_invalid_pagination(self, client, monkeypatch, page_start, page_size):
        monkeypatch.setattr("cardpicker.views.EXPLORE_SEARCH_MAX_PAGE_SIZE", 3)
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": None,
                "cardTypes": [],
                "sortBy": "dateCreatedDescending",
                "pageSize": page_size,
                "pageStart": page_start,
            },
            content_type="application/json",
        )
        assert response.status_code == 400

    def test_get_request(self, client, django_settings, snapshot):
        response = client.get(reverse(views.post_explore_search))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestCardQueryCounts:
    @pytest.fixture
    def cards(self, django_settings, example_drive_1):
        artist = CanonicalArtist.objects.create(name="Original artist")
        canonical_card = CanonicalCardFactory(artist=artist)
        return [
            CardFactory(source=example_drive_1, canonical_card=canonical_card),
            CardFactory(source=example_drive_1, canonical_card=canonical_card),
            CardFactory(
                source=example_drive_1,
                inferred_canonical_card=canonical_card,
                canonical_artist=CanonicalArtist.objects.create(name="Alternate artist"),
            ),
        ]

    @freezegun.freeze_time("2026-05-20")
    @pytest.mark.parametrize("query", [None, "island"])
    @pytest.mark.parametrize(
        "sort_by, classical_first",
        [
            ("popularityTodayDescending", True),
            ("popularityWeekDescending", False),
            ("popularityMonthDescending", True),
            ("popularityAllTimeDescending", False),
        ],
    )
    def test_explore_popularity(
        self, client, django_settings, island, island_classical, query, sort_by, classical_first
    ):
        for card, days_ago, count in [
            (island_classical, 0, 1),
            (island, 3, 2),
            (island_classical, 10, 3),
            (island, 30, 4),
        ]:
            DownloadCount.objects.create(card=card, date=dt.date.today() - dt.timedelta(days=days_ago), count=count)

        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": query,
                "cardTypes": ["CARD"],
                "sortBy": sort_by,
                "pageSize": 2,
                "pageStart": 0,
            },
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.json()["count"] == 2
        cards = response.json()["cards"]
        expected = [island_classical, island] if classical_first else [island, island_classical]
        assert [row["identifier"] for row in cards] == [card.identifier for card in expected]
        assert {row["identifier"]: row["downloads"] for row in cards} == {
            island.identifier: {"today": 0, "thisWeek": 2, "thisMonth": 2, "total": 6},
            island_classical.identifier: {"today": 1, "thisWeek": 1, "thisMonth": 4, "total": 4},
        }

    def test_post_cards(self, client, cards, django_assert_num_queries):
        identifiers = [card.identifier for card in cards]
        with django_assert_num_queries(1):
            response = client.post(
                reverse(views.post_cards), {"cardIdentifiers": identifiers}, content_type="application/json"
            )
        assert response.status_code == 200
        assert set(response.json()["results"]) == set(identifiers)

    def test_explore_search(self, client, cards, django_assert_num_queries):
        with django_assert_num_queries(3):
            response = client.post(
                reverse(views.post_explore_search),
                {
                    "searchSettings": BASE_SEARCH_SETTINGS,
                    "query": None,
                    "cardTypes": ["CARD"],
                    "sortBy": "nameAscending",
                    "pageSize": 20,
                    "pageStart": 0,
                },
                content_type="application/json",
            )
        assert response.status_code == 200
        assert {row["identifier"] for row in response.json()["cards"]} == {card.identifier for card in cards}

    @pytest.mark.usefixtures("django_settings", "island", "island_classical", "mountain")
    @pytest.mark.parametrize(
        "query, start, expected_count, expected_cards",
        [
            ("island", 0, 2, [Cards.ISLAND_CLASSICAL.value.identifier]),
            ("island", 1, 2, [Cards.ISLAND.value.identifier]),
            ("island", 2, 2, []),
            ("island", 2**31, 2, []),
            ("zzzzzz", 0, 0, []),
        ],
    )
    @pytest.mark.parametrize("fuzzy", [False, True])
    def test_search_pagination(
        self, client, django_assert_num_queries, query, start, expected_count, expected_cards, fuzzy
    ):
        settings = deepcopy(BASE_SEARCH_SETTINGS)
        settings["searchTypeSettings"]["fuzzySearch"] = fuzzy
        with django_assert_num_queries(2 if expected_cards else 1):
            response = client.post(
                reverse(views.post_explore_search),
                {
                    "searchSettings": settings,
                    "query": query,
                    "cardTypes": ["CARD"],
                    "sortBy": "dateModifiedDescending",
                    "pageSize": 1,
                    "pageStart": start,
                },
                content_type="application/json",
            )
        assert response.status_code == 200
        assert response.json()["count"] == expected_count
        assert [card["identifier"] for card in response.json()["cards"]] == expected_cards

    def test_explore_count_after_bulk_writes(self, client, cards):
        def count(card_type):
            response = client.post(
                reverse(views.post_explore_search),
                {
                    "searchSettings": BASE_SEARCH_SETTINGS,
                    "cardTypes": [card_type],
                    "sortBy": "nameAscending",
                    "pageSize": 1,
                    "pageStart": 0,
                },
                content_type="application/json",
            )
            return response.json()["count"]

        assert count("CARD") == len(cards)
        assert count("TOKEN") == 0
        card = CardFactory.build(source=cards[0].source)
        Card.objects.bulk_create([card])
        assert count("CARD") == len(cards) + 1
        card.card_type = "TOKEN"
        Card.objects.bulk_update([card], ["card_type"])
        assert count("TOKEN") == 1
        Card.objects.filter(pk=card.pk).delete()
        assert count("TOKEN") == 0

    def test_sample_cards(self, client, cards, django_assert_num_queries):
        with django_assert_num_queries(5):
            response = client.get(reverse(views.get_sample_cards))
        assert response.status_code == 200
        assert {row["identifier"] for row in response.json()["cards"]["CARD"]} == {card.identifier for card in cards}

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    def test_new_cards_page(self, client, cards, example_drive_1, django_assert_num_queries):
        with django_assert_num_queries(4):
            response = client.get(reverse(views.get_new_cards_page), {"source": example_drive_1.key, "page": 1})
        assert response.status_code == 200
        assert {row["identifier"] for row in response.json()["cards"]} == {card.identifier for card in cards}


class TestPostCards:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, django_settings, all_sources, all_cards):
        pass

    def test_get_single_card(self, client, snapshot):
        response = client.post(
            reverse(views.post_cards),
            {"cardIdentifiers": [Cards.GOBLIN.value.identifier]},
            content_type="application/json",
        )
        snapshot_response(response, snapshot)

    def test_get_multiple_cards(self, client, snapshot):
        response = client.post(
            reverse(views.post_cards),
            {"cardIdentifiers": [Cards.GOBLIN.value.identifier, Cards.DELVER_OF_SECRETS.value.identifier]},
            content_type="application/json",
        )
        snapshot_response(response, snapshot)

    def test_request_card_not_in_the_database(self, client, snapshot):
        response = client.post(
            reverse(views.post_cards),
            {"cardIdentifiers": [Cards.GOBLIN.value.identifier, "i don't exist in the database"]},
            content_type="application/json",
        )
        snapshot_response(response, snapshot)

    def test_page_equal_to_max_size(self, client, monkeypatch, snapshot):
        monkeypatch.setattr("cardpicker.views.CARDS_PAGE_SIZE", 3)
        response = client.post(
            reverse(views.post_cards),
            {
                "cardIdentifiers": [
                    Cards.GOBLIN.value.identifier,
                    Cards.DELVER_OF_SECRETS.value.identifier,
                    Cards.HUNTMASTER_OF_THE_FELLS.value.identifier,
                ]
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_page_larger_than_max_size(self, client, monkeypatch, snapshot):
        monkeypatch.setattr("cardpicker.views.CARDS_PAGE_SIZE", 2)
        response = client.post(
            reverse(views.post_cards),
            {
                "cardIdentifiers": [
                    Cards.GOBLIN.value.identifier,
                    Cards.DELVER_OF_SECRETS.value.identifier,
                    Cards.HUNTMASTER_OF_THE_FELLS.value.identifier,
                ]
            },
            content_type="application/json",
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    @pytest.mark.parametrize(
        "json_body",
        [{}, {"test": "i should be a json body but i ain't"}, {"cardIdentifiers": "i should be a list but i ain't"}],
        ids=["empty json body", "missing card_identifiers entry", "invalid card_identifiers value"],
    )
    def test_response_to_malformed_json_body(self, client, snapshot, json_body):
        response = client.post(reverse(views.post_cards), json_body, content_type="application/json")
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    def test_get_request(self, client, django_settings, snapshot):
        response = client.get(reverse(views.post_cards))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetSources:
    def test_get_multiple_sources(self, client, snapshot, all_sources):
        response = client.get(reverse(views.get_sources))
        snapshot_response(response, snapshot)

    def test_get_source_with_private_identifier(self, client, db):
        source = SourceFactory(identifier="secret", external_link=None)
        response = client.get(reverse(views.get_sources))
        response_json = response.json()
        assert len(response_json["results"]) == 1
        serialised_source = response_json["results"][str(source.pk)]
        for value in serialised_source.values():
            assert "secret" not in str(value)

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_sources))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetDFCPairs:
    def test_get_multiple_rows(self, client, snapshot, dfc_pairs):
        response = client.get(reverse(views.get_dfc_pairs))
        snapshot_response(response, snapshot)

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_dfc_pairs))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetLanguages:
    def test_get_zero_languages(self, client, django_settings):
        response = client.get(reverse(views.get_languages))
        assert response.json()["languages"] == []

    def test_get_one_language(self, client, django_settings, island_classical):
        response = client.get(reverse(views.get_languages))
        assert response.json()["languages"] == [{"name": "French", "code": "FR"}]

    def test_get_two_languages(self, client, django_settings, island, island_classical):
        response = client.get(reverse(views.get_languages))
        assert response.json()["languages"] == [{"name": "English", "code": "EN"}, {"name": "French", "code": "FR"}]

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_languages))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetTags:
    def test_explore_default_tag_exclusions(self, client, django_settings, example_drive_1):
        Tag.objects.create(name="Hidden", is_disabled_by_default=True)
        CardFactory(source=example_drive_1, tags=["Hidden"])
        CardFactory(source=example_drive_1, tags=["NSFW"])
        visible = CardFactory(source=example_drive_1, tags=["Other"])
        settings = deepcopy(BASE_SEARCH_SETTINGS)
        settings["filterSettings"]["excludesTags"] = client.get(reverse(views.get_sources)).json()[
            "defaultExcludedTags"
        ]
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": settings,
                "query": None,
                "cardTypes": [],
                "sortBy": "dateCreatedDescending",
                "pageSize": 20,
                "pageStart": 0,
            },
            content_type="application/json",
        )
        assert response.json()["count"] == 1
        assert [card["identifier"] for card in response.json()["cards"]] == [visible.identifier]

    def test_default_exclusions(self, client, django_settings):
        parent = Tag.objects.create(name="Parent")
        Tag.objects.create(name="Child", parent=parent, is_disabled_by_default=True)
        Tag.objects.create(name="NSFW")
        assert client.get(reverse(views.get_sources)).json()["defaultExcludedTags"] == ["NSFW", "Child"]
        nsfw, parent_data = client.get(reverse(views.get_tags)).json()["tags"]
        assert nsfw["isDisabledByDefault"]
        assert parent_data["children"][0]["isDisabledByDefault"]

    def test_get_no_data_tags(self, client, django_settings):
        response = client.get(reverse(views.get_tags))
        assert response.json()["tags"] == [
            {"name": "NSFW", "parent": None, "aliases": [], "children": [], "isDisabledByDefault": True},
        ]

    def test_get_one_data_tag(self, client, django_settings, tag_in_data):
        response = client.get(reverse(views.get_tags))
        assert response.json()["tags"] == [
            {"name": "NSFW", "parent": None, "aliases": [], "children": [], "isDisabledByDefault": True},
            {
                "name": "Tag in Data",
                "parent": None,
                "aliases": ["TaginData"],
                "children": [],
                "isDisabledByDefault": False,
            },
        ]

    def test_get_two_data_tags(self, client, django_settings, tag_in_data, another_tag_in_data):
        response = client.get(reverse(views.get_tags))
        assert response.json()["tags"] == [
            {
                "name": "Another Tag in Data",
                "parent": None,
                "aliases": ["AnotherTaginData"],
                "children": [],
                "isDisabledByDefault": False,
            },
            {"name": "NSFW", "parent": None, "aliases": [], "children": [], "isDisabledByDefault": True},
            {
                "name": "Tag in Data",
                "parent": None,
                "aliases": ["TaginData"],
                "children": [],
                "isDisabledByDefault": False,
            },
        ]

    def test_get_hierarchical_tags(self, client, django_settings, grandchild_tag, django_assert_num_queries):
        with django_assert_num_queries(1):
            response = client.get(reverse(views.get_tags))
        assert response.json()["tags"] == [
            {"name": "NSFW", "parent": None, "aliases": [], "isDisabledByDefault": True, "children": []},
            {
                "name": "Tag in Data",
                "parent": None,
                "aliases": ["TaginData"],
                "isDisabledByDefault": False,
                "children": [
                    {
                        "name": "Child Tag",
                        "parent": "Tag in Data",
                        "aliases": ["ChildTag"],
                        "isDisabledByDefault": False,
                        "children": [
                            {
                                "name": "Grandchild Tag",
                                "parent": "Child Tag",
                                "aliases": ["GrandchildTag"],
                                "isDisabledByDefault": False,
                                "children": [],
                            }
                        ],
                    }
                ],
            },
        ]

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_tags))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestPostCardbacks:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, django_settings, all_sources):
        pass

    def test_get_multiple_rows_unfiltered(self, client, snapshot, all_cards):
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": BASE_SEARCH_SETTINGS}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.json()["cardbacks"] == [Cards.SIMPLE_CUBE.value.identifier, Cards.SIMPLE_LOTUS.value.identifier]

    def test_get_multiple_rows_filtered_only_source_1(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_1.value.pk, True],
            [Sources.EXAMPLE_DRIVE_2.value.pk, False],
        ]
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.json()["cardbacks"] == [Cards.SIMPLE_CUBE.value.identifier]

    def test_get_multiple_rows_filtered_only_source_2(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_1.value.pk, False],
            [Sources.EXAMPLE_DRIVE_2.value.pk, True],
        ]
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.json()["cardbacks"] == [Cards.SIMPLE_LOTUS.value.identifier]

    def test_get_multiple_rows_filtered_ordered_sources(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["sourceSettings"]["sources"] = [
            [Sources.EXAMPLE_DRIVE_2.value.pk, True],
            [Sources.EXAMPLE_DRIVE_1.value.pk, True],
        ]
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.json()["cardbacks"] == [Cards.SIMPLE_LOTUS.value.identifier, Cards.SIMPLE_CUBE.value.identifier]

    def test_minimum_dpi_yielding_no_cardbacks(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["filterSettings"]["minimumDPI"] = 1200
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert len(response.json()["cardbacks"]) == 0

    def test_maximum_dpi_yielding_no_cardbacks(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["filterSettings"]["maximumDPI"] = 200
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert len(response.json()["cardbacks"]) == 0

    def test_maximum_size_yielding_no_cardbacks(self, client, snapshot, all_cards):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        search_settings["filterSettings"]["maximumDPI"] = 5
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert len(response.json()["cardbacks"]) == 0

    def test_get_one_row_filtered_one_language(self, client, snapshot, simple_cube, simple_lotus):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["languages"] = ["EN"]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 1

    def test_get_multiple_rows_filtered_two_languages(self, client, snapshot, simple_cube, simple_lotus):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["languages"] = ["EN", "DE"]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 2

    def test_get_one_row_filtered_includes_one_tag(
        self, client, snapshot, simple_cube, simple_lotus, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [another_tag_in_data.name]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 1

    def test_get_one_row_filtered_excludes_one_tag(
        self, client, snapshot, simple_cube, simple_lotus, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["excludesTags"] = [another_tag_in_data.name]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 1

    def test_get_multiple_rows_filtered_includes_one_tag(
        self, client, snapshot, simple_cube, simple_lotus, tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 2

    def test_get_one_row_filtered_includes_one_tag_and_excludes_another(
        self, client, snapshot, simple_cube, simple_lotus, tag_in_data, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name]
        search_settings["filterSettings"]["excludesTags"] = [another_tag_in_data.name]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 1

    def test_get_multiple_rows_filtered_includes_two_tags(
        self, client, snapshot, simple_cube, simple_lotus, tag_in_data, another_tag_in_data
    ):
        search_settings = deepcopy(BASE_SEARCH_SETTINGS)
        search_settings["filterSettings"]["includesTags"] = [tag_in_data.name, another_tag_in_data.name]
        search_settings["searchTypeSettings"]["filterCardbacks"] = True
        response = client.post(
            reverse(views.post_cardbacks), {"searchSettings": search_settings}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200
        assert len(response.json()["cardbacks"]) == 2

    @pytest.mark.parametrize(
        "json_body",
        [{}, ["test"], {"man": "man"}, {"searchSettings": "test2"}],
        ids=["empty json body", "array json body", "search settings not specified", "invalid search settings"],
    )
    def test_response_to_malformed_json_body(self, client, snapshot, json_body):
        response = client.post(reverse(views.post_cardbacks), json_body, content_type="application/json")
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    def test_get_request(self, client, django_settings, snapshot):
        response = client.get(reverse(views.post_cardbacks))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetImportSites:
    def test_get_multiple_sites(self, client, dummy_integration, snapshot):
        response = client.get(reverse(views.get_import_sites))
        snapshot_response(response, snapshot)

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_import_sites))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestPostImportSiteDecklist:
    @pytest.fixture(autouse=True)
    def autouse_dummy_integration(self, dummy_integration):
        pass

    def test_valid_url(self, client, django_settings, snapshot):
        response = client.post(
            reverse(views.post_import_site_decklist),
            {"url": f"https://{DummyImportSite.get_host_names()[0]}/whatever"},
            content_type="application/json",
        )
        assert response.status_code == 200
        response_json = response.json()
        assert "cards" in response_json.keys()
        assert Counter(response_json["cards"].splitlines()) == snapshot

    def test_invalid_url(self, client, django_settings, snapshot):
        response = client.post(
            reverse(views.post_import_site_decklist), {"url": "https://garbage.com"}, content_type="application/json"
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    @pytest.mark.parametrize(
        "json_body",
        [{}, {"url": "garbage and garbage accessories"}, {"test": "garbage and garbage accessories"}],
        ids=["empty json body", "malformed url", "invalid url field name"],
    )
    def test_response_to_malformed_json_body(self, client, django_settings, snapshot, json_body):
        response = client.post(reverse(views.post_import_site_decklist), json_body, content_type="application/json")
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    def test_get_request(self, client, django_settings, snapshot):
        response = client.get(reverse(views.post_import_site_decklist))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetSampleCards:
    def test_excludes_disabled_tags(self, client, django_settings):
        Tag.objects.create(name="Hidden", is_disabled_by_default=True)
        CardFactory(tags=["Hidden"])
        CardFactory(tags=["NSFW"])
        visible = CardFactory(tags=["Other"])
        cards = client.get(reverse(views.get_sample_cards)).json()["cards"]["CARD"]
        assert [card["identifier"] for card in cards] == [visible.identifier]

    def test_get_five_sample_cards(
        self,
        client,
        django_settings,
        all_sources,
        # the endpoint should consistently return exactly these five cards (in a random order)
        brainstorm,
        island,
        island_classical,
        past_in_flames_1,
        goblin,
        snapshot,
    ):
        response = client.get(reverse(views.get_sample_cards))
        assert response.status_code == 200
        json_body = response.json()
        assert set(json_body.keys()) == {"cards"}
        assert set(json_body["cards"].keys()) == {"CARD", "CARDBACK", "TOKEN"}
        # the view returns a list of cards, but the order of the cards is deliberately random
        # keying the data by card name in this way should result in deterministic snapshotting
        assert {
            card_type: {row["name"]: row for row in sorted(cards, key=lambda x: x["name"])}
            for card_type, cards in json_body["cards"].items()
        } == snapshot

    def test_get_no_cards(self, client, django_settings, all_sources, snapshot):
        response = client.get(reverse(views.get_sample_cards))
        assert response.status_code == 200
        assert response.json()["cards"] == {"CARD": [], "TOKEN": [], "CARDBACK": []}

    def test_get_three_cards_one_token(
        self,
        client,
        django_settings,
        all_sources,
        brainstorm,
        island,
        island_classical,
        goblin,
        snapshot,
    ):
        response = client.get(reverse(views.get_sample_cards))
        assert response.status_code == 200
        json_body = response.json()
        assert len(json_body["cards"]["CARD"]) == 3
        assert len(json_body["cards"]["TOKEN"]) == 1

    def test_get_four_cards_zero_tokens(
        self,
        client,
        django_settings,
        all_sources,
        brainstorm,
        island,
        island_classical,
        past_in_flames_1,
        snapshot,
    ):
        response = client.get(reverse(views.get_sample_cards))
        assert response.status_code == 200
        json_body = response.json()
        assert len(json_body["cards"]["CARD"]) == 4
        assert len(json_body["cards"]["TOKEN"]) == 0

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_sample_cards))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetContributions:
    def test_get_multiple_rows(self, client, django_settings, snapshot, all_sources, all_cards):
        response = client.get(reverse(views.get_contributions))
        snapshot_response(response, snapshot)

    def test_get_one_row(self, client, snapshot, django_settings, example_drive_1, island, island_classical):
        response = client.get(reverse(views.get_contributions))
        snapshot_response(response, snapshot)

    def test_get_source_with_no_cards(self, client, django_settings, snapshot, all_sources):
        response = client.get(reverse(views.get_contributions))
        snapshot_response(response, snapshot)

    def test_with_no_sources(self, client, django_settings, snapshot, db):
        response = client.get(reverse(views.get_contributions))
        snapshot_response(response, snapshot)

    def test_get_contribution_with_private_identifier(self, client, db):
        SourceFactory(identifier="secret", external_link=None)
        response = client.get(reverse(views.get_contributions))
        response_json = response.json()
        assert len(response_json["sources"]) == 1
        serialised_source = response_json["sources"][0]
        for value in serialised_source.values():
            assert "secret" not in str(value)

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_contributions))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetInfo:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, populated_database):
        pass

    def test_mtg_integration(self, client, settings):
        settings.GAME = "MTG"
        response = client.get(reverse(views.get_info))
        assert response.json()["info"]["gameIntegration"] == {"name": "MTG", "canonicalCardSource": "Scryfall"}

    def test_no_game_integration(self, client, settings):
        settings.GAME = ""
        response = client.get(reverse(views.get_info))
        assert response.json()["info"]["gameIntegration"] is None

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_info))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestGetSearchEngineHealth:
    def test_search_unavailable(self, client, monkeypatch):
        def unavailable():
            raise OperationalError()

        monkeypatch.setattr(Card.objects, "exists", unavailable)
        response = client.get(reverse(views.get_search_engine_health))
        assert response.json() == {"online": False}

    def test_search_healthy(self, client, django_settings, snapshot):
        response = client.get(reverse(views.get_search_engine_health))
        snapshot_response(response, snapshot)
        assert response.json()["online"] is True

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_search_engine_health))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestNewCardsFirstPages:
    @pytest.fixture(autouse=True)
    def autouse_django_settings(self, django_settings):
        pass

    @pytest.fixture(autouse=True)
    def six_card_page(self, monkeypatch) -> None:
        # just to make this more testable with few `Card` fixtures
        monkeypatch.setattr("cardpicker.search.search_functions.NEW_CARDS_PAGE_SIZE", 6)

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    def test_basic_case(self, client, all_sources, all_cards, snapshot):
        response = client.get(reverse(views.get_new_cards_first_pages))
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    @freezegun.freeze_time(dt.datetime(2024, 1, 2))
    def test_no_data_in_date_range(self, client, all_sources, all_cards, snapshot):
        response = client.get(reverse(views.get_new_cards_first_pages))
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_no_cards(self, client, all_sources, snapshot):
        response = client.get(reverse(views.get_new_cards_first_pages))
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_no_sources(self, client, snapshot):
        response = client.get(reverse(views.get_new_cards_first_pages))
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_new_cards_first_pages))
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestNewCardsPage:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, django_settings, all_sources, all_cards):
        pass

    @pytest.fixture(autouse=True)
    def six_card_page(self, monkeypatch) -> None:
        # just to make this more testable with few `Card` fixtures
        monkeypatch.setattr("cardpicker.search.search_functions.NEW_CARDS_PAGE_SIZE", 6)

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    def test_get_full_first_page(self, client, snapshot):
        response = client.get(
            reverse(views.get_new_cards_page), {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": 1}
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    def test_get_partial_first_page(self, client, snapshot):
        response = client.get(
            reverse(views.get_new_cards_page), {"source": Sources.EXAMPLE_DRIVE_2.value.key, "page": 1}
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    def test_get_full_second_page(self, client, snapshot):
        response = client.get(
            reverse(views.get_new_cards_page), {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": 2}
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    @freezegun.freeze_time(dt.datetime(2024, 1, 2))
    def test_no_data_in_date_range(self, client, snapshot):
        response = client.get(
            reverse(views.get_new_cards_page), {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": 1}
        )
        snapshot_response(response, snapshot)
        assert response.status_code == 200

    def test_post_request(self, client, django_settings, snapshot):
        response = client.post(reverse(views.get_new_cards_page))
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    @freezegun.freeze_time(dt.datetime(2023, 1, 2))
    @pytest.mark.parametrize(
        "params",
        [
            {},
            {"source": "garbage", "page": 1},
            {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": 0},
            {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": -1},
            {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": "heck"},
            {"garbage": Sources.EXAMPLE_DRIVE_1.value.key, "page": 1},
            {"source": Sources.EXAMPLE_DRIVE_1.value.key, "garbage": 1},
            {"source": Sources.EXAMPLE_DRIVE_1.value.key, "page": 10},
        ],
        ids=[
            "no params",
            "invalid source",
            "zero page",
            "negative page",
            "non-number page",
            "no source field",
            "no page field",
            "page out of range for source",
        ],
    )
    def test_response_to_malformed_json_body(self, client, django_settings, snapshot, params):
        response = client.get(reverse(views.get_new_cards_page), params)
        snapshot_response(response, snapshot)
        assert response.status_code == 400


class TestPostDownloadCounts:
    @pytest.fixture(autouse=True)
    def autouse_populated_database(self, django_settings, all_sources, all_cards):
        pass

    def test_get_request(self, client, snapshot):
        response = client.get(reverse(views.post_download_counts))
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    @pytest.mark.parametrize(
        "json_body",
        [{}, ["test"], {"invalid": "data"}],
        ids=["empty json body", "gave it an array", "invalid field"],
    )
    def test_response_to_malformed_json_body(self, client, snapshot, json_body):
        response = client.post(reverse(views.post_download_counts), json_body, content_type="application/json")
        snapshot_response(response, snapshot)
        assert response.status_code == 400

    def test_records_downloads_for_known_identifiers(self, client):
        response = client.post(
            reverse(views.post_download_counts),
            {"cardIdentifiers": [Cards.BRAINSTORM.value.identifier]},
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
        assert DownloadCount.objects.get(card__identifier=Cards.BRAINSTORM.value.identifier).count == 1

    def test_counts_each_known_card_once_per_request(self, client):
        brainstorm = Cards.BRAINSTORM.value.identifier
        island = Cards.ISLAND.value.identifier
        for identifiers in [[brainstorm], [brainstorm, island, island, "unknown"]]:
            client.post(
                reverse(views.post_download_counts),
                {"cardIdentifiers": identifiers},
                content_type="application/json",
            )
        assert dict(DownloadCount.objects.values_list("card__identifier", "count")) == {brainstorm: 2, island: 1}

    def test_unknown_identifiers_ignored(self, client):
        response = client.post(
            reverse(views.post_download_counts),
            {"cardIdentifiers": ["this-identifier-does-not-exist"]},
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
        assert DownloadCount.objects.count() == 0

    def test_empty_identifier_list(self, client):
        response = client.post(
            reverse(views.post_download_counts),
            {"cardIdentifiers": []},
            content_type="application/json",
        )
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
        assert DownloadCount.objects.count() == 0


@pytest.mark.usefixtures("django_settings")
class TestCanonicalCardSearch:
    @pytest.fixture
    def search(self, client):
        def post(**params):
            return client.post(
                reverse(views.post_canonical_card_search),
                {
                    "searchSettings": BASE_SEARCH_SETTINGS,
                    "cardTypes": ["CARD"],
                    "pageStart": 0,
                    "pageSize": 6,
                    **params,
                },
                content_type="application/json",
            )

        return post

    def test_names(self, search, example_drive_1, django_assert_num_queries):
        original = CanonicalCardFactory(front__name="Æther Gust", is_default=True)
        other = CanonicalCardFactory(front__name="Æther Gust", canonical_id=original.canonical_id)
        unused = CanonicalCardFactory(front__name="Æther Gust", canonical_id=original.canonical_id)
        CardFactory(source=example_drive_1, canonical_card=original, inferred_canonical_card=unused)
        CardFactory(source=example_drive_1, canonical_card=original)
        CardFactory(source=example_drive_1, inferred_canonical_card=other)
        CardFactory(source=example_drive_1, name="Æther Gust")
        with django_assert_num_queries(1):
            response = search(query="aether gust")
        assert response.json() == {
            "count": 1,
            "names": [{"canonicalId": str(original.canonical_id), "name": original.name, "printingCount": 2}],
        }
        assert search(query="gust").json() == {"count": 0, "names": []}
        assert search(query=None, pageStart=1).json() == {"count": 1, "names": []}

    def test_searchable_face_names(self, search, example_drive_1):
        printing = CanonicalCardFactory(front__name="Urza’s Saga (2)")
        CardFactory(source=example_drive_1, canonical_card=printing)
        assert search(query="Urzas  Saga 2").json()["count"] == 1
        assert search(query="Urzas // Saga 2").json()["count"] == 1
        assert search(query="Urzas Saga").json()["count"] == 0

        face = printing.faces.get()
        face.name = "Kiki-Jiki, Mirror Breaker"
        face.save(update_fields=["name"])
        printing.faces.create(position=1, name="Urza's Saga")
        assert search(query="Kiki Jiki Mirror Breaker//Urza’s Saga").json()["count"] == 0
        result = search(query="Kiki Jiki Mirror Breaker").json()
        assert result["names"][0]["name"] == "Kiki-Jiki, Mirror Breaker // Urza's Saga"

    def test_double_faced_printing(self, search, example_drive_1, django_assert_num_queries):
        front, back = "Huntmaster of the Fells", "Ravager of the Fells"
        printing = CanonicalCardFactory(front__name=front, front__small_thumbnail_url="front.jpg")
        printing.faces.create(position=1, name=back, small_thumbnail_url="back.jpg")
        CardFactory(source=example_drive_1, name=front, canonical_card=printing)
        CardFactory(source=example_drive_1, name=back, inferred_canonical_card=printing)
        combined = f"{front} // {back}"
        oracle_id = str(printing.canonical_id)

        for fuzzy in (False, True):
            settings = deepcopy(BASE_SEARCH_SETTINGS)
            settings["searchTypeSettings"]["fuzzySearch"] = fuzzy
            assert search(query=combined, searchSettings=settings).json() == {"count": 0, "names": []}

        for term in (front, back):
            with django_assert_num_queries(1):
                result = search(query=term).json()
            assert result == {
                "count": 1,
                "names": [{"canonicalId": oracle_id, "name": combined, "printingCount": 1}],
            }

        with django_assert_num_queries(2):
            page = search(canonicalId=oracle_id).json()
        assert page["count"] == 1
        [result] = page["printings"]
        assert result["smallThumbnailUrls"] == ["front.jpg", "back.jpg"]
        assert {card["name"] for card in result["cards"]} == {front, back}

    def test_group_by_oracle_id(self, search, example_drive_1):
        first = CanonicalCardFactory(front__name="Island", is_default=True)
        alias = CanonicalCardFactory(front__name="Alternate", canonical_id=first.canonical_id)
        separate = CanonicalCardFactory(front__name="Island")
        for printing in (first, alias, separate):
            CardFactory(source=example_drive_1, canonical_card=printing)
        names = search(query="Island").json()["names"]
        assert {row["canonicalId"]: row["printingCount"] for row in names} == {
            str(first.canonical_id): 2,
            str(separate.canonical_id): 1,
        }
        assert search(query="Alternate").json()["names"] == [
            {"canonicalId": str(first.canonical_id), "name": "Island", "printingCount": 2}
        ]

    @pytest.mark.parametrize("sort_by", [None, SortBy.dateCreatedDescending])
    def test_fuzzy_name_ranking_and_pagination(self, search, example_drive_1, sort_by):
        settings = deepcopy(BASE_SEARCH_SETTINGS)
        settings["searchTypeSettings"]["fuzzySearch"] = True
        for name in ["A Bolt", "Bolt Storm", "Bolt", "Bolster"]:
            CardFactory(source=example_drive_1, canonical_card=CanonicalCardFactory(front__name=name))
        params = {"query": "boLT", "searchSettings": settings, "pageSize": 2, "sortBy": sort_by}
        first = search(**params).json()
        assert first["count"] == 3
        assert [row["name"] for row in first["names"]] == ["Bolt", "Bolt Storm"]
        assert search(**params, pageStart=2).json()["names"][0]["name"] == "A Bolt"

    def test_printings(self, search, example_drive_1, django_assert_num_queries):
        first = CanonicalCardFactory(
            front__name="Island", expansion__name="Alpha", front__small_thumbnail_url="island.jpg"
        )
        second = CanonicalCardFactory(
            front__name="Island", expansion__name="Beta", canonical_id=first.canonical_id, is_default=True
        )
        explicit = CardFactory(
            source=example_drive_1, canonical_card=first, inferred_canonical_card=second, priority=10
        )
        inferred = CardFactory(source=example_drive_1, inferred_canonical_card=first, priority=1)
        last = CardFactory(source=example_drive_1, canonical_card=second)
        params = {"canonicalId": str(first.canonical_id)}
        with django_assert_num_queries(2):
            response = search(**params)
        assert response.status_code == 200, response.content
        data = response.json()
        assert set(data) == {"count", "printings"}
        assert data["count"] == 2
        assert data["printings"][0]["smallThumbnailUrls"] == ["island.jpg"]
        assert data["printings"][0]["expansionCode"] == first.expansion.code
        assert data["printings"][0]["collectorNumber"] == first.collector_number
        assert [p["identifier"] for p in data["printings"]] == [str(first.identifier), str(second.identifier)]
        assert [[c["identifier"] for c in p["cards"]] for p in data["printings"]] == [
            [explicit.identifier, inferred.identifier],
            [last.identifier],
        ]
        assert search(**params, pageSize=1, pageStart=1).json() == {"count": 2, "printings": data["printings"][1:]}
        assert search(**params, pageStart=2).json() == {"count": 2, "printings": []}

    def test_filter_before_counting(self, search, example_drive_1, example_drive_2):
        first = CanonicalCardFactory(front__name="Island")
        other = CanonicalCardFactory(front__name="Island", canonical_id=first.canonical_id)
        match = CardFactory(source=example_drive_1, canonical_card=first)
        favorite = CardFactory(source=example_drive_1, canonical_card=first)
        CardFactory(source=example_drive_2, canonical_card=other)
        CardFactory(source=example_drive_1, canonical_card=other, card_type="TOKEN")
        CardFactory(source=example_drive_1, canonical_card=other, tags=["NSFW"])
        settings = deepcopy(BASE_SEARCH_SETTINGS)
        settings["sourceSettings"]["sources"][1][1] = False
        settings["filterSettings"]["excludesTags"] = ["NSFW"]
        assert search(query=None, searchSettings=settings).json()["names"][0]["printingCount"] == 1
        assert search(query=None, cardIdentifiers=[]).json() == {"count": 0, "names": []}
        assert search(query=None, cardIdentifiers=[match.identifier]).json()["names"][0]["printingCount"] == 1
        params = {"canonicalId": str(first.canonical_id), "searchSettings": settings}
        assert search(**params, cardIdentifiers=[]).json() == {"count": 0, "printings": []}
        data = search(**params, cardIdentifiers=[favorite.identifier]).json()
        assert data["count"] == 1
        assert [card["identifier"] for card in data["printings"][0]["cards"]] == [favorite.identifier]

    @pytest.mark.parametrize(
        ("sort_by", "expected"),
        [
            (SortBy.nameAscending, ["Alpha", "Beta", "Gamma"]),
            (SortBy.nameDescending, ["Gamma", "Beta", "Alpha"]),
            (SortBy.dateCreatedAscending, ["Beta", "Gamma", "Alpha"]),
            (SortBy.dateCreatedDescending, ["Alpha", "Gamma", "Beta"]),
            (SortBy.dateModifiedAscending, ["Gamma", "Alpha", "Beta"]),
            (SortBy.dateModifiedDescending, ["Beta", "Alpha", "Gamma"]),
            (SortBy.popularityTodayDescending, ["Gamma", "Beta", "Alpha"]),
            (SortBy.popularityWeekDescending, ["Gamma", "Beta", "Alpha"]),
            (SortBy.popularityMonthDescending, ["Gamma", "Beta", "Alpha"]),
            (SortBy.popularityAllTimeDescending, ["Gamma", "Beta", "Alpha"]),
        ],
    )
    def test_sorting(self, search, example_drive_1, sort_by, expected):
        island = CanonicalCardFactory(front__name="Island", expansion__name="Zulu", is_default=True)
        first = CanonicalCardFactory(front__name="Island", canonical_id=island.canonical_id, expansion__name="Alpha")
        CardFactory(source=example_drive_1, canonical_card=CanonicalCardFactory(front__name="Forest"))
        CardFactory(source=example_drive_1, canonical_card=island)
        for name, created, modified, downloads in [("Beta", 1, 6, 1), ("Gamma", 2, 4, 2), ("Alpha", 3, 5, 0)]:
            card = CardFactory(
                source=example_drive_1,
                canonical_card=first,
                name=name,
                date_created=dt.datetime(2024, 1, created, tzinfo=dt.UTC),
                date_modified=dt.datetime(2024, 1, modified, tzinfo=dt.UTC),
            )
            if downloads:
                DownloadCount.objects.create(card=card, date=dt.date.today(), count=downloads)

        result = search(query=None, sortBy=sort_by).json()
        assert [row["name"] for row in result["names"]] == ["Forest", "Island"]
        printings = search(canonicalId=str(island.canonical_id), sortBy=sort_by).json()["printings"]
        assert [p["expansionName"] for p in printings] == ["Alpha", "Zulu"]
        assert [card["name"] for card in printings[0]["cards"]] == expected
        if sort_by.value.startswith("popularity"):
            assert printings[0]["cards"][0]["downloads"]["today"] == 2

    @pytest.mark.parametrize(
        "params",
        [
            {},
            {"query": "a", "canonicalId": "36cd2364-d113-47d1-b2c4-b088d9eb88dd"},
            {"canonicalId": "bad"},
            {"canonicalId": None},
            {"query": None, "pageStart": -1},
            {"query": None, "pageSize": 0},
            {"query": None, "pageSize": 101},
            {"query": None, "extra": True},
            {"query": None, "cardIdentifiers": [42]},
        ],
    )
    def test_invalid_request(self, search, params):
        assert search(**params).status_code == 400

    def test_malformed_json(self, client):
        response = client.post(reverse(views.post_canonical_card_search), "{", content_type="application/json")
        assert response.status_code == 400

    def test_method(self, client):
        assert client.get(reverse(views.post_canonical_card_search)).status_code == 400

    def test_filter_by_inferred_printing(self, client, example_drive_1, brainstorm_canonical_card):
        card = CardFactory(source=example_drive_1, name="Island", inferred_canonical_card=brainstorm_canonical_card)
        CardFactory(
            source=example_drive_1,
            name="Island",
            canonical_card=CanonicalCardFactory(),
            inferred_canonical_card=brainstorm_canonical_card,
        )
        response = client.post(
            reverse(views.post_editor_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "queries": {
                    "key": {"query": "Island", "cardType": "CARD", "expansionCode": "ice", "collectorNumber": "61"}
                },
            },
            content_type="application/json",
        )
        assert response.json()["results"]["key"] == [card.identifier]

    @pytest.mark.parametrize("sort_by", ["nameAscending", "popularityAllTimeDescending"])
    @pytest.mark.parametrize("empty", [True, False])
    def test_explore_favorites(self, client, island, island_classical, sort_by, empty):
        favorites = [] if empty else [island.identifier]
        response = client.post(
            reverse(views.post_explore_search),
            {
                "searchSettings": BASE_SEARCH_SETTINGS,
                "query": "island",
                "cardTypes": ["CARD"],
                "sortBy": sort_by,
                "cardIdentifiers": favorites,
                "pageSize": 10,
                "pageStart": 0,
            },
            content_type="application/json",
        )
        assert response.json()["count"] == len(favorites)
        assert [row["identifier"] for row in response.json()["cards"]] == favorites
