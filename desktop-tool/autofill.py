# nuitka-project: --mode=onefile
# nuitka-project: --include-data-files=client_secrets.json=client_secrets.json
# nuitka-project: --include-data-files=post-launch.html=post-launch.html
# nuitka-project: --noinclude-pytest-mode=nofollow
# nuitka-project: --windows-icon-from-ico=favicon.ico
# nuitka-project-if: {OS} == "Windows":
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/macos/selenium-manager
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/linux/selenium-manager
# nuitka-project-if: {OS} == "Darwin":
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/windows/selenium-manager.exe
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/linux/selenium-manager
# nuitka-project-if: {OS} == "Linux":
#    nuitka-project: --include-module=wakepy._linux._jeepney_dbus
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/windows/selenium-manager.exe
#    nuitka-project: --noinclude-data-files=selenium/webdriver/common/macos/selenium-manager


import logging
import os
import sys
from contextlib import nullcontext
from typing import Optional, Union

import click
from wakepy import keepawake

from src.constants import Browsers, ImageResizeMethods, TargetSites
from src.driver import AutofillDriver
from src.exc import ValidationException
from src.formatting import bold
from src.io import DEFAULT_WORKING_DIRECTORY, create_image_directory_if_not_exists
from src.logging import configure_loggers, logger
from src.order import CardOrder, aggregate_and_split_orders
from src.pdf_maker import PdfExporter
from src.processing import ImagePostProcessingConfig
from src.web_server import WebServer

# https://stackoverflow.com/questions/12492810/python-how-can-i-make-the-ansi-escape-codes-to-work-also-in-windows
os.system("")  # enables ansi escape characters in terminal


def prompt_if_no_arguments(prompt: str) -> Union[str, bool]:
    """
    We only prompt users to specify some flags if the tool was executed with no command-line arguments.
    """

    return f"{prompt} (Press Enter if you're not sure.)" if len(sys.argv) == 1 else False


@click.command(context_settings={"show_default": True})
@click.option("-d", "--directory", default=None, help="The directory to search for order XML files.")
@click.option(
    "-b",
    "--browser",
    prompt=prompt_if_no_arguments("Which web browser should the tool run on?"),
    default=Browsers.chrome.name,
    type=click.Choice(
        sorted(browser.name for browser in Browsers if browser != Browsers.safari or sys.platform == "darwin"),
        case_sensitive=False,
    ),
    help="For Safari on macOS, run 'safaridriver --enable' once and quit Safari before starting.",
)
@click.option(
    "--binary-location",
    default=None,
    help=(
        "The file path to your browser's binary (executable). "
        "You only need to specify this if you have installed your browser of choice but the tool is unable "
        "to locate it at startup. This is most likely to occur if using the Brave browser."
    ),
)
@click.option(
    "--site",
    prompt=prompt_if_no_arguments("Which site should the tool auto-fill your project into?"),
    default=TargetSites.MakePlayingCards.name,
    type=click.Choice(sorted([site.name for site in TargetSites]), case_sensitive=False),
    help="The card printing site into which your order should be auto-filled.",
)
@click.option(
    "--auto-save/--no-auto-save",
    default=None,
    show_default="enabled except for Safari",
    help="Save each batch to your account. Safari requires a direct MakePlayingCards login.",
    is_flag=True,
)
@click.option(
    "--auto-save-threshold",
    type=click.IntRange(1, None),
    default=5,
    help="Save after this many changed images and at the end of each face.",
)
@click.option(
    "--exportpdf",
    default=False,
    help="Create a PDF export of the card images instead of creating a project with a printing site.",
    is_flag=True,
)
@click.option(
    "--allowsleep/--disallow-sleep",
    default=False,
    help="Controls whether the system is allowed to fall asleep during execution.",
    is_flag=True,
)
@click.option(
    "--image-post-processing/--no-image-post-processing",
    default=True,
    prompt=prompt_if_no_arguments(
        "Should the tool post-process your images to reduce upload times? "
        "By default, images will be downscaled to 800 DPI."
    ),
    help="Post-process images to reduce file upload time.",
    is_flag=True,
)
@click.option(
    "--max-dpi",
    default=800,
    type=click.IntRange(100, 1200),
    help="Images above this DPI will be downscaled to it before being uploaded to the targeted site.",
)
@click.option(
    "--downscale-alg",
    default=ImageResizeMethods.LANCZOS.name,
    type=click.Choice(sorted([str(x.name) for x in ImageResizeMethods])),
    help=(
        "The algorithm used when downscaling images to the max DPI. "
        "See the link below for a performance comparison of each option: "
        "\nhttps://pillow.readthedocs.io/en/latest/handbook/concepts.html#filters-comparison-table"
    ),
)
@click.option(
    "--combine-orders/--no-combine-orders",
    default=True,
    help="If True, compatible orders will be combined into a single order where possible.",
    is_flag=True,
)
@click.option(
    "--log-level",
    default=logging.getLevelName(logging.INFO),
    type=click.Choice(
        [
            logging.getLevelName(logging.CRITICAL),
            logging.getLevelName(logging.FATAL),
            logging.getLevelName(logging.ERROR),
            logging.getLevelName(logging.WARNING),
            logging.getLevelName(logging.WARN),
            logging.getLevelName(logging.INFO),
            logging.getLevelName(logging.DEBUG),
            logging.getLevelName(logging.NOTSET),
        ]
    ),
    help="Controls the level of logs written to standard output.",
)
@click.option(
    "--write-debug-logs",
    default=False,
    help="If True, debug logs about the tool's actions will be logged to autofill_log.txt in the tool's directory.",
    is_flag=True,
)
# @click.option(  # TODO: finish implementing jpeg conversion
#     "--convert-to-jpeg",
#     default=True,
#     type=click.BOOL,
#     help="If this flag is set, non-JPEG images will be converted to JPEG before being uploaded to the targeted site.",
#     is_flag=True,
# )
def main(
    auto_save: Optional[bool],
    auto_save_threshold: int,
    browser: str,
    directory: Optional[str],
    binary_location: Optional[str],
    site: str,
    exportpdf: bool,
    allowsleep: bool,
    image_post_processing: bool,
    max_dpi: int,
    downscale_alg: str,
    combine_orders: bool,
    log_level: str,
    write_debug_logs: bool,
    # convert_to_jpeg: bool,
) -> None:
    selected_browser = Browsers[browser]
    target_site = TargetSites[site]
    using_safari = selected_browser == Browsers.safari
    if not exportpdf:
        if using_safari and binary_location is not None:
            raise click.UsageError("Safari uses the system browser. Omit --binary-location.")
        if auto_save and not selected_browser.supports_accounts(target_site):
            raise click.UsageError("Safari only supports --auto-save on MakePlayingCards.")
        if auto_save is None:
            auto_save = not using_safari
            if len(sys.argv) == 1 and selected_browser.supports_accounts(target_site):
                auto_save = click.confirm("Automatically save this project to your account?", default=auto_save)

    working_directory: str = DEFAULT_WORKING_DIRECTORY
    if directory:
        if not os.path.isdir(directory):
            raise Exception(
                "Working directory was specified but is not a directory (or it doesn't exist): "
                f"{bold(working_directory)}"
            )
        working_directory = directory
    os.chdir(working_directory)
    create_image_directory_if_not_exists(working_directory=working_directory)

    if binary_location and not os.path.isdir(binary_location):
        raise Exception(
            f"Binary location was specified but is not a directory (or it doesn't exist): {bold(binary_location)}"
        )

    configure_loggers(
        working_directory=working_directory,
        log_debug_to_file=write_debug_logs,
        stdout_log_level=logging.getLevelName(log_level),
    )
    runner = None
    try:
        with keepawake(keep_screen_awake=True) if not allowsleep else nullcontext():
            logger.info("MPC Autofill desktop tool has successfully initialised!")
            if not allowsleep:
                logger.info("System sleep is being prevented during this execution.")
            if image_post_processing:
                logger.info("Images are being post-processed during this execution.")
            post_processing_config = (
                ImagePostProcessingConfig(max_dpi=max_dpi, downscale_alg=ImageResizeMethods[downscale_alg])
                if image_post_processing
                else None
            )
            if exportpdf:
                PdfExporter(order=CardOrder.from_xmls_in_folder(working_directory=working_directory)[0]).execute(
                    post_processing_config=post_processing_config
                )
            else:
                card_orders = aggregate_and_split_orders(
                    orders=CardOrder.from_xmls_in_folder(working_directory=working_directory),
                    target_site=target_site,
                    combine_orders=combine_orders,
                )
                if using_safari and len(card_orders) > 1:
                    raise click.UsageError("Safari can only fill one project per run. Select one project at a time.")
                if using_safari:
                    logger.info("Leave the Safari window untouched until review. Answer prompts in the terminal.")
                web_server = WebServer()
                runner = AutofillDriver(
                    browser=selected_browser,
                    target_site=target_site,
                    binary_location=binary_location,
                    starting_url=web_server.server_url(),
                )
                runner.execute_orders(
                    orders=card_orders,
                    auto_save_threshold=auto_save_threshold if auto_save else None,
                    post_processing_config=post_processing_config,
                )
                exit_prompt = (
                    "Click inside the Safari window and choose Stop Session to take control. "
                    "Save your project in Safari before pressing Enter to exit."
                    if using_safari
                    else f"Press {bold('Enter')} to close this window - your browser window will remain open."
                )
                input(
                    f"If this software has brought you joy and you'd like to throw a few bucks my way,\n"
                    f"you can find my tip jar here: {bold('https://www.buymeacoffee.com/chilli.axe')} Thank you!\n\n"
                    f"{exit_prompt}\n"
                )
    except (click.ClickException, click.Abort):
        if using_safari and runner is not None:
            runner.driver.quit()
        raise
    except ValidationException as e:
        input(f"There was a problem with your order file:\n\n{bold(e)}\n\nPress Enter to exit.")
        sys.exit(0)
    except Exception as e:
        logger.exception("Uncaught exception")
        logger.info(f"An uncaught exception occurred:\n{bold(e)}\n")
        input("Press Enter to exit.")


if __name__ == "__main__":
    click.echo(
        "▙▗▌▛▀▖▞▀▖ ▞▀▖   ▐     ▗▀▖▗▜▜ \n"
        "▌▘▌▙▄▘▌   ▙▄▌▌ ▌▜▀ ▞▀▖▐  ▄▐▐ \n"
        "▌ ▌▌  ▌ ▖ ▌ ▌▌ ▌▐ ▖▌ ▌▜▀ ▐▐▐ \n"
        "▘ ▘▘  ▝▀  ▘ ▘▝▀▘ ▀ ▝▀ ▐  ▀▘▘▘\n"
    )
    main()
