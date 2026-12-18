import datetime as dt
import textwrap
import time
from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from typing import Iterator, Optional

import attr
import enlighten
from InquirerPy import inquirer

from src.constants import (
    PROJECT_MAX_SIZE,
    THREADS,
    Browsers,
    OrderFulfilmentMethod,
    States,
    TargetSites,
)
from src.exc import InvalidStateException
from src.formatting import bold
from src.logging import logger
from src.order import CardImageCollection, CardOrder
from src.processing import ImagePostProcessingConfig
from src.utils import log_hours_minutes_seconds_elapsed


@attr.s
class AutofillDriver(ABC):
    browser: Browsers = attr.ib(default=Browsers.chrome)
    binary_location: Optional[str] = attr.ib(default=None)  # path to browser executable
    target_site: TargetSites = attr.ib(default=TargetSites.MakePlayingCards)
    headless: bool = attr.ib(default=False)
    starting_url: str = attr.ib(default="data:")

    # internal properties (init=False)
    state: str = attr.ib(init=False, default=States.initialising)
    action: Optional[str] = attr.ib(init=False, default=None)
    manager: enlighten.Manager = attr.ib(init=False, default=attr.Factory(enlighten.get_manager))
    status_bar: enlighten.StatusBar = attr.ib(init=False, default=False)
    order_progress_bar: enlighten.Counter = attr.ib(init=False, default=None)
    download_bar: enlighten.Counter = attr.ib(init=False, default=None)
    upload_bar: enlighten.Counter = attr.ib(init=False, default=None)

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

        today = dt.date.today().strftime("%Y-%m-%d")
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

    @abstractmethod
    def initialise_driver(self) -> None:
        ...

    @abstractmethod
    def authenticate(self) -> None:
        ...

    @abstractmethod
    def prepare_project(self, order: CardOrder, fulfilment_method: OrderFulfilmentMethod) -> CardOrder:
        ...

    @abstractmethod
    def process_images(self, images: CardImageCollection) -> Iterator[bool]:
        """Yield whether each completed image changed the project."""

    @abstractmethod
    def save_project_to_user_account(self, order: CardOrder) -> None:
        ...

    @abstractmethod
    def page_to_backs(self, order: CardOrder) -> None:
        ...

    @abstractmethod
    def page_to_review(self) -> None:
        ...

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
