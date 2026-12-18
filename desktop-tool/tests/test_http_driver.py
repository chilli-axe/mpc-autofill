import asyncio
import json
import os
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from bs4 import BeautifulSoup
from PIL import Image

from src.constants import THREADS, Faces, OrderFulfilmentMethod, SourceType, States
from src.http_driver import HttpDriver, ProjectFace, bracket, project_id
from src.order import CardImage, CardImageCollection, CardOrder, Details


def face(count, layer="front"):
    return ProjectFace({"Layer": layer, "ImageInfo": "", "CropInfo": "", "DesignCount": count})


@pytest.fixture
def driver(monkeypatch):
    monkeypatch.setattr(HttpDriver, "initialise_driver", lambda self: None)
    monkeypatch.setattr(HttpDriver, "initialise_bars", lambda self: None)
    monkeypatch.setattr(HttpDriver, "set_state", lambda self, state, action=None: setattr(self, "state", state))
    driver = HttpDriver()
    driver.upload_bar = Mock()
    driver.analyse = AsyncMock(side_effect=lambda source, slot: {"SourceID": source["ID"]})
    driver.upload = AsyncMock(side_effect=lambda image: {"ID": image.pid})
    with asyncio.Runner() as runner:
        driver.runner = runner
        yield driver


def collection(*hashes):
    images = CardImageCollection(num_slots=len(hashes))
    for index, pid in enumerate(hashes):
        image = CardImage(drive_id=str(index), slots={index}, pid=pid)
        images.append(image)
        image.downloaded = pid is not None
        images.queue.put(image)
    return images


def test_project_id_and_bracket():
    assert project_id("https://example.org/editor?ssid=ABC&step=2") == "ABC"
    page = BeautifulSoup(
        '<select id="size"><option value="36"></option><option value="18"></option></select>', "html.parser"
    )
    assert bracket(page, "size", 18) == 18
    assert bracket(page, "size", 19) == 36


def test_reuse_and_preserve_matched_slots(driver):
    crop = {"SourceID": "A", "Rotate": 90}
    driver.face = ProjectFace(
        {
            "Layer": "front",
            "DesignCount": 3,
            "ImageInfo": '[{"ID":"A"}]',
            "CropInfo": json.dumps([[crop], [None], [None]]),
        }
    )
    assert list(driver.process_images(collection("A", "A", None))) == [False, False, True]
    driver.upload.assert_not_called()
    driver.analyse.assert_awaited_once()
    form = driver.face.form()
    assert json.loads(form["frontCropInfo"]) == [[crop], [{"SourceID": "A"}], [None]]
    assert json.loads(form["frontImageList"]) == [{"ID": "A"}]


def test_deduplicate_in_flight(driver):
    driver.face = face(2)
    images = collection("A", "A")
    assert list(driver.process_images(images)) == [False, True]
    driver.upload.assert_awaited_once()
    assert driver.face.slots == [[{"SourceID": "A"}], [{"SourceID": "A"}]]
    assert images.cards_by_id["0"].slots == {0}


def test_parallelism_and_recovery(driver):
    active = 0
    peak = 0
    limits = []

    async def upload(image):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        limits.append(driver.upload_limit)
        await asyncio.sleep(0)
        active -= 1
        if len(limits) == THREADS and image.pid == "0":
            driver.check_upload(SimpleNamespace(status=520, ok=False))
        return {"ID": image.pid}

    driver.upload = upload
    driver.face = face(20)
    results = list(driver.process_images(collection(*map(str, range(20)))))
    assert results == [True] * 20
    assert peak == THREADS == 5
    assert len(limits) == 21
    assert limits[5] == 4
    assert limits[-1] == 5
    assert driver.upload_limit == 5


def test_repeated_520s_stop_at_one_worker(driver):
    async def fail(image):
        driver.check_upload(SimpleNamespace(status=520, ok=False))

    driver.upload = AsyncMock(side_effect=fail)
    driver.face = face(2)
    assert list(driver.process_images(collection("A", "B"))) == [False, False]
    assert driver.upload.await_count == 6
    assert driver.upload_limit == 1
    assert driver.face.slots == [[None], [None]]


@pytest.mark.parametrize("threshold,expected", [(None, []), (2, [4, 6]), (3, [5]), (10, [6])])
def test_save_counts_changes_and_flushes_after_skips(driver, threshold, expected):
    saves = []
    processed = []

    def process(images):
        for change in [False, True, False, True, True, False]:
            processed.append(change)
            yield change

    driver.process_images = process
    driver.save_project_to_user_account = lambda order: saves.append(len(processed))
    driver.upload_and_insert_images(CardOrder(), CardImageCollection(), threshold)
    assert saves == expected


def test_expand_shared_back_on_append(driver):
    driver.state = States.paging_to_backs
    driver.face = face(3)
    back = face(1, "back")
    back.slots = [[{"SourceID": "A"}]]
    back.images = {"A": {"ID": "A"}}
    driver.post_design = AsyncMock()
    driver.load_face = AsyncMock(return_value=back)
    driver.configure_face = AsyncMock(return_value=face(3, "back"))
    order = CardOrder(details=Details(3), backs=collection("B").offset_slots(2))
    order.backs.cards_by_id["0"].pid = "B"
    driver.page_to_backs(order)
    driver.insert_backs(order, None)
    assert [slot[0]["SourceID"] for slot in driver.face.slots] == ["A", "A", "B"]
    assert set(driver.face.images) == {"A", "B"}


def test_sign_in_uses_browser_requests(driver):
    page = Mock()
    page.goto = AsyncMock()
    page.locator.return_value.first.wait_for = AsyncMock()
    driver.playwright = Mock()
    driver.playwright.chromium.launch = AsyncMock(return_value=Mock(new_page=AsyncMock(return_value=page)))
    driver.site = driver.target_site.value
    driver.request = AsyncMock()
    driver.authenticate()
    page.goto.assert_awaited_once_with(driver.site.login_url, wait_until="domcontentloaded")
    page.locator.assert_called_once_with(f'a[href="{driver.site.logout_url}"]')
    page.locator.return_value.first.wait_for.assert_awaited_once()
    assert driver.request is page.context.request


def test_save_writes_face_before_account_save(driver):
    driver.face = face(2)
    driver.site = driver.target_site.value
    driver.ssid = "ABC"
    response = AsyncMock()
    response.body.return_value = b"<Values><Value>SUCCESS</Value></Values>"
    driver.request = AsyncMock()
    driver.request.post.return_value = response
    driver.save_project_to_user_account(CardOrder(name="Demo"))
    write, save = driver.request.post.await_args_list
    assert write.args == (driver.url("design/dn_keep_transition_data.aspx"),)
    assert write.kwargs["form"] == driver.face.form()
    assert save.args == (driver.url("design/dn_project_save.aspx"),)
    assert save.kwargs["form"] == {"name": driver.get_project_name("Demo")}


def test_refused_project_write_stops_save(driver):
    driver.face = face(2)
    driver.site = driver.target_site.value
    driver.ssid = "ABC"
    driver.request = AsyncMock()
    driver.request.post.return_value.body.return_value = b"<Values><Value>ERROR</Value></Values>"
    with pytest.raises(ValueError, match="keep_transition_data"):
        driver.save_project_to_user_account(CardOrder())
    driver.request.post.assert_awaited_once()


@pytest.mark.skipif(os.environ.get("MPC_LIVE_TEST") != "1", reason="Creates a guest project and uploads images to MPC")
def test_guest_project_in_separate_session(tmp_path: Path):
    fronts = CardImageCollection(face=Faces.front, num_slots=THREADS)
    backs = CardImageCollection(face=Faces.back, num_slots=THREADS)
    for slot in range(THREADS):
        path = tmp_path / f"{slot}.png"
        Image.new("RGB", (816, 1110), uuid4().int % (1 << 24)).save(path)
        fronts.append(CardImage(str(path), SourceType.LOCAL_FILE, {slot}, path.name, str(path)))
    backs.append(CardImage(str(path), SourceType.LOCAL_FILE, set(range(THREADS)), path.name, str(path)))
    order = CardOrder("Guest test", Details(THREADS), fronts, backs)
    driver = HttpDriver(headless=True)
    try:
        driver.execute_order(order, OrderFulfilmentMethod.new_project, None, None)
        ssid = driver.ssid
    finally:
        driver.close()

    reader = HttpDriver(headless=True)
    try:
        reader.ssid = ssid
        front = reader.runner.run(reader.load_face("front"))
        back = reader.runner.run(reader.load_face("back"))
        assert [slot[0]["SourceID"] for slot in front.slots] == [image.pid for image in fronts.cards_by_id.values()]
        assert back.slots[0][0]["SourceID"] == backs.cards_by_id[str(path)].pid
        preview = reader.runner.run(reader.get_page(reader.url("design/dn_preview_layout.aspx")))
        assert len(preview.select("a[href*=dn_preview_quality] img")) == 2 * THREADS
    finally:
        reader.close()
