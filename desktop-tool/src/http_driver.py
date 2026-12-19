import asyncio
import json
import mimetypes
import plistlib
import shutil
import subprocess
import sys
import textwrap
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from functools import cache
from pathlib import Path
from typing import Any, Iterator, Optional
from urllib.parse import parse_qs, urlsplit
from xml.etree.ElementTree import ParseError

import attr
import enlighten
from bs4 import BeautifulSoup
from defusedxml.ElementTree import fromstring
from InquirerPy import inquirer
from playwright.async_api import APIResponse, Error, Page, async_playwright

from src.constants import (
    PROJECT_MAX_SIZE,
    THREADS,
    Browsers,
    Cardstocks,
    OrderFulfilmentMethod,
    States,
    TargetSites,
)
from src.exc import InvalidStateException
from src.formatting import bold
from src.image_cdn import ImagePostProcessingConfig
from src.logging import logger
from src.order import CardImage, CardImageCollection, CardOrder
from src.utils import log_hours_minutes_seconds_elapsed


def brave_binary_location() -> str:
    return {
        "linux": "/usr/bin/brave-browser",
        "darwin": "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        "win32": r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
    }[sys.platform]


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
class HttpDriver:
    browser: Browsers = attr.ib(default=Browsers.chrome)
    binary_location: Optional[str] = attr.ib(default=None)  # path to browser executable
    target_site: TargetSites = attr.ib(default=TargetSites.MakePlayingCards)
    headless: bool = attr.ib(default=False)

    # internal properties (init=False)
    state: str = attr.ib(init=False, default=States.initialising)
    action: Optional[str] = attr.ib(init=False, default=None)
    manager: enlighten.Manager = attr.ib(init=False, default=attr.Factory(enlighten.get_manager))
    status_bar: enlighten.StatusBar = attr.ib(init=False, default=False)
    order_progress_bar: enlighten.Counter = attr.ib(init=False, default=None)
    download_bar: enlighten.Counter = attr.ib(init=False, default=None)
    upload_bar: enlighten.Counter = attr.ib(init=False, default=None)

    page: Optional[Page] = attr.ib(init=False, default=None)
    ssid: str = attr.ib(init=False)
    face: ProjectFace = attr.ib(init=False)
    upload_limit: int = attr.ib(init=False, default=THREADS)
    successes: int = attr.ib(init=False, default=0)

    def initialise_bars(self) -> None:
        # set the total for upload/download bars to 0 here, then change the total according to each order
        # as they're processed
        status_format = "State: {state}, Action: {action}"
        self.status_bar = self.manager.status_bar(
            status_format=status_format, state=bold(self.state), action=bold("N/A"), position=1, autorefresh=True
        )
        self.order_progress_bar = self.manager.counter(
            total=0, desc="Projects Auto-Filled", position=2, autorefresh=True
        )
        self.download_bar = self.manager.counter(total=0, desc="Images Downloaded   ", position=3, autorefresh=True)
        self.upload_bar = self.manager.counter(total=0, desc="Images Uploaded     ", position=4, autorefresh=True)
        self.status_bar.refresh()
        self.order_progress_bar.refresh()
        self.download_bar.refresh()
        self.upload_bar.refresh()

    def configure_bars_for_order(self, order: CardOrder) -> None:
        num_images = len(order.fronts.cards_by_id) + len(order.backs.cards_by_id)
        self.set_state(state=States.initialising, action=None)
        self.upload_bar.total = num_images
        self.download_bar.total = num_images
        self.upload_bar.update(-self.upload_bar.count)
        self.download_bar.update(-self.download_bar.count)
        self.upload_bar.refresh()
        self.download_bar.refresh()

    def __attrs_post_init__(self) -> None:
        self.initialise_bars()
        self.initialise_driver()
        self.set_state(States.initialised)

    @staticmethod
    @cache
    def get_project_name(order_name: Optional[str]) -> str:
        """
        Format the card order's name such that it's suitable for naming a project with.
        Project names in the MakePlayingCards family of sites seem to have a maximum length of 32 characters.
        We chop off the appropriate amount of the resultant name such that we can still include today's date
        in the name.
        """

        today = date.today().strftime("%Y-%m-%d")
        max_project_name_length = 32 - 1 - len(today)  # include a space
        project_name = order_name if order_name is not None else "Project"
        if len(project_name) > max_project_name_length:
            project_name = project_name[0 : max_project_name_length - 3] + "..."
        return f"{project_name} {today}"

    def set_state(self, state: str, action: Optional[str] = None) -> None:
        self.state = state
        self.action = action
        self.status_bar.update(state=bold(self.state), action=bold(self.action or "N/A"))
        self.status_bar.refresh()

    def assert_state(self, expected_state: States) -> None:
        if self.state != expected_state:
            raise InvalidStateException(expected_state, self.state)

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
                    downloaded = images.next_download()
                    remaining -= 1
                    if downloaded is None:
                        yield False
                        continue
                    image = downloaded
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

    @staticmethod
    def append_order(order: CardOrder, current_project_size: int) -> CardOrder:
        if order.details.quantity + current_project_size > PROJECT_MAX_SIZE:
            logger.warning(f"Cards beyond the project limit of {PROJECT_MAX_SIZE} will be ignored.")
        return order.offset_slots(offset=current_project_size, allowed_to_exceed_project_max_size=True).truncate()

    def upload_and_insert_images(
        self, order: CardOrder, images: CardImageCollection, auto_save_threshold: Optional[int]
    ) -> None:
        changes = 0
        for changed in self.process_images(images):
            if changed:
                changes += 1
                if changes == auto_save_threshold:
                    self.save_project_to_user_account(order)
                    changes = 0
            self.upload_bar.update()
            self.upload_bar.refresh()
        if auto_save_threshold is not None and changes:
            self.save_project_to_user_account(order)

    def insert_fronts(self, order: CardOrder, auto_save_threshold: Optional[int]) -> None:
        self.assert_state(States.inserting_fronts)
        self.upload_and_insert_images(order=order, images=order.fronts, auto_save_threshold=auto_save_threshold)
        self.set_state(States.paging_to_backs)

    def insert_backs(self, order: CardOrder, auto_save_threshold: Optional[int]) -> None:
        self.assert_state(States.inserting_backs)
        self.upload_and_insert_images(order=order, images=order.backs, auto_save_threshold=auto_save_threshold)

        self.set_state(States.paging_to_review)

    def execute_order(
        self,
        order: CardOrder,
        fulfilment_method: OrderFulfilmentMethod,
        auto_save_threshold: Optional[int],
        post_processing_config: Optional[ImagePostProcessingConfig],
    ) -> None:
        t = time.time()
        self.configure_bars_for_order(order=order)
        with ThreadPoolExecutor(max_workers=THREADS) as pool:
            order.fronts.download_images(
                pool=pool, download_bar=self.download_bar, post_processing_config=post_processing_config
            )
            order.backs.download_images(
                pool=pool, download_bar=self.download_bar, post_processing_config=post_processing_config
            )
            if fulfilment_method != OrderFulfilmentMethod.new_project or auto_save_threshold is not None:
                self.authenticate()

            logger.info(f"Auto-filling {bold(order.name or 'Unnamed Project')}")
            logger.info("  " + order.get_overview())
            self.set_state(States.defining_order)
            order = self.prepare_project(order, fulfilment_method)
            self.insert_fronts(order=order, auto_save_threshold=auto_save_threshold)
            self.page_to_backs(order=order)
            self.insert_backs(order=order, auto_save_threshold=auto_save_threshold)
            self.page_to_review()
        log_hours_minutes_seconds_elapsed(t)
        logger.info(
            textwrap.dedent(
                f"""
                Please review your project and ensure everything has been uploaded correctly before finalising with
                {self.target_site.name}. If any images failed to download, links to download them will have been printed
                above. If you need to make any changes to your order, you can do so by adding it to your Saved Projects
                and editing in your normal browser.
                """
            )
        )

    def execute_orders(
        self,
        orders: list[CardOrder],
        auto_save_threshold: Optional[int],
        post_processing_config: Optional[ImagePostProcessingConfig],
    ) -> None:
        logger.info(f"{bold(len(orders))} project/s are scheduled to be auto-filled. They are:")
        for i, order in enumerate(orders, start=1):
            logger.info(f"{i}. {bold(order.name or 'Unnamed Project')}")
            logger.info("  " + order.get_overview())

        self.order_progress_bar.total = len(orders)
        self.order_progress_bar.refresh()
        for i, order in enumerate(orders, start=1):
            logger.info(f"Auto-filling project {bold(i)} of {bold(len(orders))}.")

            fulfilment_method: OrderFulfilmentMethod = inquirer.select(
                message="How would you like to upload this order?",
                choices=[
                    OrderFulfilmentMethod.new_project,
                    OrderFulfilmentMethod.append_to_project,
                    OrderFulfilmentMethod.continue_project,
                ],
                default=OrderFulfilmentMethod.new_project,
            ).execute()

            self.execute_order(
                order=order,
                fulfilment_method=fulfilment_method,
                auto_save_threshold=auto_save_threshold,
                post_processing_config=post_processing_config,
            )
            self.order_progress_bar.update()
            self.order_progress_bar.refresh()
            if i < len(orders):
                if auto_save_threshold is not None:
                    logger.info("Please add this project to your cart before continuing.")
                input(f"Press {bold('Enter')} to continue with auto-filling the next project.\n")
