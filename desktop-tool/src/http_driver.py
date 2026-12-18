import asyncio
import json
import mimetypes
import plistlib
import shutil
import subprocess
import sys
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator, Optional
from urllib.parse import parse_qs, urlsplit
from xml.etree.ElementTree import ParseError

import attr
from bs4 import BeautifulSoup
from defusedxml.ElementTree import fromstring
from playwright.async_api import APIResponse, Error, Page, async_playwright

from src.constants import (
    THREADS,
    Browsers,
    Cardstocks,
    OrderFulfilmentMethod,
    States,
    TargetSites,
)
from src.driver import AutofillDriver
from src.logging import logger
from src.order import CardImage, CardImageCollection, CardOrder
from src.webdrivers import brave_binary_location


def default_browser() -> Browsers:
    name = ""
    if sys.platform == "linux" and shutil.which("xdg-settings"):
        name = subprocess.run(["xdg-settings", "get", "default-web-browser"], capture_output=True, text=True).stdout
    elif sys.platform == "win32":
        import winreg

        key = r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice"
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as choice:
                name = winreg.QueryValueEx(choice, "ProgId")[0]
        except FileNotFoundError:
            pass
    elif sys.platform == "darwin":
        settings = Path.home() / "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist"
        if settings.exists():
            handlers = plistlib.loads(settings.read_bytes()).get("LSHandlers", [])
            name = next((h.get("LSHandlerRoleAll", "") for h in handlers if h.get("LSHandlerURLScheme") == "https"), "")
    return next((browser for browser in Browsers if browser.name in name.lower()), Browsers.chrome)


def bracket(page: BeautifulSoup, dropdown: str, quantity: int) -> int:
    sizes = [int(option["value"]) for option in page.select(f"#{dropdown} option")]
    return min(size for size in sizes if size >= quantity)


def project_id(url: str) -> str:
    return parse_qs(urlsplit(url).query)["ssid"][0]


ImageInfo = dict[str, Any]


@attr.s
class ProjectFace:
    base: dict[str, Any] = attr.ib()
    images: dict[str, ImageInfo] = attr.ib(init=False)
    slots: list[list[Optional[ImageInfo]]] = attr.ib(init=False)

    def __attrs_post_init__(self) -> None:
        self.images = {image["ID"]: image for image in json.loads(self.base["ImageInfo"] or "[]")}
        self.slots = json.loads(self.base["CropInfo"] or "[]")
        count = self.base["DesignCount"]
        self.slots = self.slots[:count]
        self.slots.extend([None] for _ in range(count - len(self.slots)))

    def changed_slots(self, image: CardImage) -> list[int]:
        return [
            slot
            for slot in sorted(image.slots)
            if 0 <= slot < len(self.slots) and (self.slots[slot][0] or {}).get("SourceID") != image.pid
        ]

    def form(self) -> dict[str, str]:
        layer = self.base["Layer"]
        return {
            f"{layer}CropInfo": json.dumps(self.slots, separators=(",", ":")),
            f"{layer}ImageList": json.dumps(list(self.images.values()), separators=(",", ":")),
            f"{layer}DesignModePage": f"dn_playingcards_mode_n{layer[0]}.aspx",
            "expand": "null",
            "mapinfo": "[]",
        }


@attr.s
class HttpDriver(AutofillDriver):
    page: Optional[Page] = attr.ib(init=False, default=None)
    ssid: str = attr.ib(init=False)
    face: ProjectFace = attr.ib(init=False)
    upload_limit: int = attr.ib(init=False, default=THREADS)
    successes: int = attr.ib(init=False, default=0)

    def initialise_driver(self) -> None:
        self.runner = asyncio.Runner()
        self.playwright = self.runner.run(async_playwright().start())
        self.site = self.target_site.value
        self.request = self.runner.run(self.playwright.request.new_context(base_url=self.site.base_url))

    def close(self) -> None:
        if self.page and self.page.context.browser:
            self.runner.run(self.page.context.browser.close())
        self.runner.run(self.playwright.stop())
        self.runner.close()

    def authenticate(self) -> None:
        self.runner.run(self.sign_in())

    async def sign_in(self) -> None:
        if self.page is None:
            channel = "msedge" if self.browser == Browsers.edge else "chrome"
            binary = self.binary_location
            if self.browser == Browsers.brave and not binary:
                binary = brave_binary_location()
            browser = await self.playwright.chromium.launch(
                channel=channel, executable_path=binary, headless=self.headless
            )
            self.page = await browser.new_page()
            await self.request.dispose()
            self.request = self.page.context.request
        elif await self.page.locator(f'a[href="{self.site.logout_url}"]').count():
            return
        self.set_state(States.defining_order, "Awaiting user sign-in")
        await self.page.goto(self.site.login_url, wait_until="domcontentloaded")
        logger.info(f"Sign in to {self.target_site.name} in the browser window to continue.")
        await self.page.locator(f'a[href="{self.site.logout_url}"]').first.wait_for(state="attached", timeout=0)

    def url(self, route: str) -> str:
        return self.site.format_url(f"{route}?ssid={self.ssid}")

    async def get_page(self, url: str) -> BeautifulSoup:
        response = await self.request.get(url, fail_on_status_code=True)
        return BeautifulSoup(await response.text(), "html.parser")

    async def create_project(self, order: CardOrder) -> str:
        page = await self.get_page(self.site.starting_url)
        stock = self.site.cardstock_site_name_mapping[Cardstocks(order.details.stock)]
        options = page.select(f"#{self.site.cardstock_dropdown_element_id} option")
        params: dict[str, str | int] = {
            "itemid": page.select_one("#hidd_itemid")["value"],
            "attachno": next(option["value"] for option in options if option.get_text(strip=True) == stock),
            "pcs": bracket(page, self.site.quantity_dropdown_element_id, order.details.quantity),
            "qty": 1,
        }
        if self.target_site == TargetSites.MakePlayingCards:
            params.update(packid="PB_043", processno="PPR_0009")
        if order.details.foil:
            if self.site.supports_foil:
                params["producteffectno"] = self.site.foil_dropdown_element_value
            else:
                logger.warning(f"{self.target_site.name} does not support foil. Creating a non-foil project.")
        response = await self.request.get(self.site.accept_settings_url, params=params, fail_on_status_code=True)
        return project_id(response.url)

    async def load_face(self, layer: str) -> ProjectFace:
        page = await self.get_page(self.url(f"products/playingcard/design/dn_playingcards_{layer}_dynamic.aspx"))
        parameters = page.select_one("#hdParameter")
        if not parameters:
            raise ValueError(f"Could not load the {layer} editor from {self.target_site.name}.")
        return ProjectFace(json.loads(parameters["value"])["Base"])

    async def configure_face(self, layer: str, quantity: int, same_image: bool = False) -> ProjectFace:
        url = self.url(f"products/playingcard/design/dn_playingcards_mode_n{layer[0]}.aspx")
        page = await self.get_page(url)
        form = {field["name"]: field.get("value", "") for field in page.select('input[type="hidden"][name]')}
        count = 1 if same_image else quantity
        form.update(
            __EVENTTARGET="btn_next_step", hidd_mode="ImageText", hidd_totalcount=quantity, hidd_design_count=count
        )
        if layer == "front":
            packing = json.loads(form["hidd_packing_condition_info"])
            form.update(
                txt_card_number=quantity,
                dro_total_count=bracket(page, "dro_total_count", quantity),
                hidd_material_no=packing["AttachNo"],
                hidd_packing_no=packing["PackingNo"],
            )
        await self.request.post(url, form=form, fail_on_status_code=True)
        face = await self.load_face(layer)
        if face.base["DesignCount"] != count:
            raise ValueError(f"Unexpected {layer} size returned by {self.target_site.name}")
        return face

    async def select_project(self) -> str:
        if self.page is None:
            raise RuntimeError("Sign in before selecting a saved project.")
        await self.page.goto(self.site.saved_projects_url, wait_until="domcontentloaded")
        logger.info("Click 'Continue to edit' on your saved project to continue.")
        await self.page.wait_for_url("**/*?ssid=*", timeout=0, wait_until="domcontentloaded")
        ssid = project_id(self.page.url)
        await self.page.goto("about:blank")
        return ssid

    def prepare_project(self, order: CardOrder, fulfilment_method: OrderFulfilmentMethod) -> CardOrder:
        if fulfilment_method == OrderFulfilmentMethod.new_project:
            self.ssid = self.runner.run(self.create_project(order))
        else:
            self.ssid = self.runner.run(self.select_project())
            if fulfilment_method == OrderFulfilmentMethod.append_to_project:
                front = self.runner.run(self.load_face("front"))
                order = self.append_order(order, front.base["TotalCount"])
        self.face = self.runner.run(self.configure_face("front", order.details.quantity))
        self.set_state(States.inserting_fronts)
        return order

    async def post_design(self, action: str, form: dict[str, Any]) -> str:
        response = await self.request.post(self.url(f"design/dn_{action}.aspx"), form=form, fail_on_status_code=True)
        value = fromstring(await response.body()).findtext("Value")
        if not value or (action != "product_analysis_photo" and value != "SUCCESS"):
            raise ValueError(f"{self.target_site.name} failed to {action}: {value}")
        return value

    def save_project_to_user_account(self, order: CardOrder) -> None:
        self.runner.run(self.post_design("keep_transition_data", self.face.form()))
        self.runner.run(self.post_design("project_save", {"name": self.get_project_name(order.name)}))

    def page_to_backs(self, order: CardOrder) -> None:
        self.assert_state(States.paging_to_backs)
        self.runner.run(self.post_design("keep_transition_data", self.face.form()))
        back = self.runner.run(self.load_face("back"))
        single_back = len(order.backs.cards_by_id) == 1 and len(back.slots) <= 1
        same = single_back and next(iter(order.backs.cards_by_id.values())).slots == set(range(order.details.quantity))
        self.face = self.runner.run(self.configure_face("back", order.details.quantity, same))
        if len(back.slots) == 1 and not same:
            self.face.slots = [back.slots[0] for _ in self.face.slots]
            self.face.images.update(back.images)
        self.set_state(States.inserting_backs)

    def page_to_review(self) -> None:
        self.assert_state(States.paging_to_review)
        self.runner.run(self.post_design("keep_transition_data", self.face.form()))
        url = self.url("design/dn_preview_layout.aspx")
        print(f"Review or share your project (anyone with the link can edit it): {url}")
        if self.page:
            self.runner.run(self.page.goto(url, wait_until="domcontentloaded"))
        elif not self.headless:
            webbrowser.open(url)
        self.set_state(States.finished)

    async def upload(self, image: CardImage) -> ImageInfo:
        if self.target_site == TargetSites.MakePlayingCards:
            response = await self.request.post(
                "https://cd2.makeplayingcards.com/uploader/ck_product.ashx",
                form={"co": image.pid},
                headers={"Referer": self.site.base_url + "/", "Origin": self.site.base_url},
            )
            self.check_upload(response)
            data = (await response.text()).strip()
            if data.startswith("{"):
                return json.loads(data)
        if not image.file_path:
            raise ValueError("Missing image path")
        path = Path(image.file_path)
        response = await self.request.post(
            self.site.format_url("uploader/up_product.aspx"),
            headers={"Referer": self.site.insert_fronts_url, "Origin": self.site.base_url},
            multipart={
                "fileData": {
                    "name": path.name,
                    "mimeType": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                    "buffer": path.read_bytes(),
                },
                "un": self.face.base["UserName"],
                "layer": self.face.base["Layer"],
                "st": datetime.now().strftime("%Y/%m/%d %H:%M:%S.%f")[:-3],
                "pt": "0",
                "ip": "",
            },
            timeout=120000,
        )
        self.check_upload(response)
        page = BeautifulSoup(await response.text(), "html.parser")
        info = page.select_one("#hidd_image_info")
        if not info or not info.get("value"):
            raise ValueError("No image returned by the uploader")
        return json.loads(info["value"])

    def check_upload(self, response: APIResponse) -> None:
        if response.status == 520:
            self.upload_limit = max(1, self.upload_limit - 1)
            self.successes = 0
            logger.warning(f"HTTP 520 from uploader. Limiting concurrent uploads to {self.upload_limit}.")
        if not response.ok:
            raise ValueError(f"Upload returned HTTP {response.status}")

    async def analyse(self, source: ImageInfo, slot: int) -> ImageInfo:
        base = self.face.base
        layout = json.loads(base["UnpickInfo"])[0]
        result = await self.post_design(
            "product_analysis_photo",
            {
                "photoindex": slot,
                "width": layout["Width"],
                "height": layout["Height"],
                "dpi": layout["Resolution"],
                "auto": layout["AutoDirection"],
                "scale": 1,
                "source": json.dumps(source),
                "filter": "",
                "productCode": base["ProductCode"],
                "designCode": base["ProductDesign"],
                "face": base["Layer"],
                "sortNo": 0,
                "applyMask": layout["ApplyMask"],
                "pix": 0,
            },
        )
        crop = json.loads(result).get("CropInfo")
        if not crop or crop.get("SourceID") != source["ID"]:
            raise ValueError("The editor did not return a crop for the uploaded image")
        return crop

    async def prepare_image(self, image: CardImage, slot: int) -> tuple[ImageInfo, ImageInfo]:
        source = self.face.images.get(image.pid or "")
        if source is None:
            source = await self.upload(image)
            if source["ID"] != image.pid:
                raise ValueError("Uploaded image hash differs from local file")
            self.successes += 1
            if self.successes == 10:
                self.upload_limit = min(THREADS, self.upload_limit + 1)
                self.successes = 0
        return source, await self.analyse(source, slot)

    def process_images(self, images: CardImageCollection) -> Iterator[bool]:
        pending: dict[asyncio.Task[tuple[ImageInfo, ImageInfo]], CardImage] = {}
        retries: list[CardImage] = []
        attempts: dict[str, int] = {}
        remaining = len(images.cards_by_id)
        while remaining or pending or retries:
            while len(pending) < self.upload_limit and (retries or remaining):
                if retries:
                    image = retries.pop()
                else:
                    if pending and images.queue.empty():
                        break
                    drive_id, downloaded = images.queue.get()
                    remaining -= 1
                    if not downloaded:
                        yield False
                        continue
                    image = images.cards_by_id[drive_id]
                    image.generate_pid()
                slots = self.face.changed_slots(image)
                if not image.pid or not slots:
                    yield False
                    continue
                duplicate = next((task for task, other in pending.items() if other.pid == image.pid), None)
                if duplicate:
                    other = pending[duplicate]
                    pending[duplicate] = attr.evolve(other, slots=other.slots.union(slots))
                    yield False
                    continue
                self.set_state(self.state, f'Uploading "{image.name}"')
                task = self.runner.get_loop().create_task(self.prepare_image(image, slots[0]))
                pending[task] = image
            if not pending:
                continue
            waiting_for_download = remaining and len(pending) < self.upload_limit
            done, _ = self.runner.run(
                asyncio.wait(
                    pending, timeout=0.1 if waiting_for_download else None, return_when=asyncio.FIRST_COMPLETED
                )
            )
            for task in done:
                image = pending.pop(task)
                try:
                    source, crop = task.result()
                except (Error, ValueError, ParseError) as exc:
                    attempts[image.drive_id] = attempts.get(image.drive_id, 0) + 1
                    if attempts[image.drive_id] < 3:
                        logger.warning(f"Retrying {image.name}: {exc}")
                        retries.append(image)
                        continue
                    logger.warning(f"Skipping {image.name} after three attempts: {exc}")
                    yield False
                    continue
                self.face.images[source["ID"]] = source
                for slot in self.face.changed_slots(image):
                    self.face.slots[slot] = [crop]
                yield True
