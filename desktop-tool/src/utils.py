import time
from math import floor
from xml.etree import ElementTree
from xml.etree.ElementTree import Element

from src.logging import logger

if TYPE_CHECKING:  # necessary to avoid circular import
    from src.selenium_driver import SeleniumDriver

F = TypeVar("F", bound=Callable[..., Any])


def unpack_element(element: ElementTree.Element, tags: list[str]) -> dict[str, ElementTree.Element]:
    """
    Unpacks `element` according to expected tags. Expected tags that don't have elements in `element` have
    value None in the return dictionary.
    """

    return {tag: Element(tag) for tag in tags} | {item.tag: item for item in element}


def time_to_hours_minutes_seconds(t: float) -> tuple[int, int, int]:
    hours = int(floor(t / 3600))
    mins = int(floor(t / 60) - hours * 60)
    secs = int(t - (mins * 60) - (hours * 3600))
    return hours, mins, secs


def log_hours_minutes_seconds_elapsed(t0: float) -> None:
    hours, mins, secs = time_to_hours_minutes_seconds(time.time() - t0)
    time_elapsed_string = (
        "Elapsed time: "
        + (f"{hours} hour{'s' if hours != 1 else ''}, " if hours > 0 else "")
        + f"{mins} minute{'s' if mins != 1 else ''} and {secs} second{'s' if secs != 1 else ''}."
    )
    logger.info(time_elapsed_string)
