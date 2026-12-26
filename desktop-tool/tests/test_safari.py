import sys
from contextlib import nullcontext
from unittest.mock import Mock, call, patch

import click
import pytest
from autofill import main
from click.testing import CliRunner
from selenium.common.exceptions import NoSuchWindowException, TimeoutException

from src import safari
from src.constants import Browsers, OrderFulfilmentMethod
from src.driver import AutofillDriver
from src.order import CardImage, CardImageCollection
from src.webdrivers import get_safari_driver


def test_safari_driver_requirements(monkeypatch):
    monkeypatch.setattr(sys, "platform", "linux")
    with pytest.raises(ValueError, match="macOS"):
        get_safari_driver()
    monkeypatch.setattr(sys, "platform", "darwin")
    with pytest.raises(ValueError, match="headless"):
        get_safari_driver(headless=True)


requires_macos = pytest.mark.skipif(sys.platform != "darwin", reason="Safari is only offered on macOS")


@requires_macos
@pytest.mark.parametrize(
    "args", [["--binary-location=/Applications/Safari.app"], ["--auto-save", "--site", "PrinterStudio"]]
)
def test_safari_rejects_incompatible_options(args):
    result = CliRunner().invoke(main, ["-b", "safari", *args])
    assert result.exit_code == 2
    assert args[0].split("=")[0] in result.output


@pytest.mark.parametrize(
    "browser, args, threshold",
    [
        (Browsers.chrome, [], 5),
        pytest.param(Browsers.safari, [], None, marks=requires_macos),
        pytest.param(Browsers.safari, ["--auto-save", "--auto-save-threshold", "3"], 3, marks=requires_macos),
        pytest.param(Browsers.safari, ["--no-auto-save"], None, marks=requires_macos),
    ],
)
def test_browser_options(tmp_path, monkeypatch, browser, args, threshold):
    monkeypatch.chdir(tmp_path)
    with (
        patch("autofill.configure_loggers"),
        patch("autofill.CardOrder.from_xmls_in_folder", return_value=[Mock()]),
        patch("autofill.WebServer"),
        patch("autofill.AutofillDriver") as launch,
    ):
        result = CliRunner().invoke(main, ["-b", browser.name, "--allowsleep", "-d", str(tmp_path), *args], input="\n")
    assert result.exit_code == 0
    assert launch.call_args.kwargs["browser"] == browser
    assert launch.return_value.execute_orders.call_args.kwargs["auto_save_threshold"] == threshold
    assert ("Stop Session" in result.output) == (browser == Browsers.safari)


@pytest.fixture
def safari_driver():
    with patch.object(AutofillDriver, "__attrs_post_init__"):
        return AutofillDriver(browser=Browsers.safari, driver=Mock())


@pytest.mark.parametrize(
    "method, threshold, requires_account",
    [
        (OrderFulfilmentMethod.new_project, None, False),
        (OrderFulfilmentMethod.new_project, 5, True),
        (OrderFulfilmentMethod.continue_project, None, True),
        (OrderFulfilmentMethod.append_to_project, 5, True),
    ],
)
def test_account_required_for_editing_or_auto_save(method, threshold, requires_account):
    driver = Mock()
    order = Mock()
    AutofillDriver.execute_order(driver, order, method, threshold, None)
    assert driver.authenticate.called == requires_account
    assert driver.open_saved_project.called == (method != OrderFulfilmentMethod.new_project)
    assert driver.editing_existing_project == driver.open_saved_project.called


def test_existing_session_skips_login():
    driver = Mock()
    driver.execute_script.return_value = True
    safari.sign_in(driver)
    driver.get.assert_not_called()
    driver.find_element.assert_not_called()


@pytest.mark.parametrize("url", ["https://example.org/login.aspx", safari.MPC.login_url])
def test_unexpected_login_page_or_form_stops_before_prompt(url):
    driver = Mock(current_url=url)
    driver.execute_script.return_value = False
    with patch("src.safari.click.prompt") as prompt, pytest.raises(click.ClickException):
        safari.sign_in(driver)
    prompt.assert_not_called()


def test_debug_logging_prevents_password_prompt(monkeypatch):
    monkeypatch.setenv("SE_DEBUG", "true")
    driver = Mock()
    driver.execute_script.return_value = False
    with patch("src.safari.click.prompt") as prompt, pytest.raises(click.ClickException, match="SE_DEBUG"):
        safari.sign_in(driver)
    prompt.assert_not_called()


def test_sign_in_submits_once_and_waits_for_confirmation():
    driver = Mock(current_url=safari.MPC.login_url)
    email, password, submit = Mock(), Mock(), Mock()
    driver.find_element.side_effect = [email, password, submit]
    with (
        patch("src.safari.signed_in", return_value=False) as signed_in,
        patch("src.safari.page_wait") as wait,
        patch("src.safari.click.prompt", side_effect=["test@example.invalid", "placeholder"]) as prompt,
    ):
        safari.sign_in(driver)
    prompt.assert_called_with("MPC password", hide_input=True)
    email.send_keys.assert_called_once_with("test@example.invalid")
    password.send_keys.assert_called_once_with("placeholder")
    driver.execute_script.assert_called_with("arguments[0].click()", submit)
    wait.return_value.until.assert_called_once_with(signed_in)


def test_unconfirmed_sign_in_stops_before_download(safari_driver):
    safari_driver.configure_bars_for_order = Mock()
    safari_driver.status_bar = Mock()
    safari_driver.driver.current_url = safari.MPC.login_url
    order = Mock()
    with (
        patch("src.safari.signed_in", return_value=False),
        patch("src.safari.click.prompt", side_effect=["test@example.invalid", "placeholder"]),
        patch("src.safari.click_link") as submit,
        patch("src.safari.page_wait") as wait,
        pytest.raises(click.ClickException, match="not confirmed"),
    ):
        wait.return_value.until.side_effect = TimeoutException()
        safari_driver.execute_order(order, OrderFulfilmentMethod.new_project, 5, None)
    submit.assert_called_once()
    order.fronts.download_images.assert_not_called()


def test_empty_saved_projects_stops_before_edit():
    driver = Mock(current_url=safari.MPC.saved_projects_url)
    driver.execute_script.return_value = []
    with patch("src.safari.signed_in", return_value=True), pytest.raises(click.ClickException, match="No saved"):
        safari.select_project(driver)


def test_select_second_of_two_identically_named_projects_on_next_page():
    driver = Mock(current_url=safari.MPC.saved_projects_url)
    next_page, first, second = Mock(text="Next"), Mock(), Mock()
    driver.find_elements.side_effect = [[next_page], []]
    driver.execute_script.side_effect = [
        [["Other", None, None, first]],
        [["Project", None, None, first], ["Project", None, None, second]],
    ]
    with (
        patch("src.safari.signed_in", return_value=True),
        patch("src.safari.inquirer.select") as select,
        patch("src.safari.click.confirm", return_value=True) as confirm,
        patch("src.safari.click_link") as click_link,
        patch("src.safari.page_wait") as wait,
    ):
        select.return_value.execute.side_effect = ["Next page", "2. Project"]
        wait.return_value.until.return_value = "selected"
        assert safari.select_project(driver) == "selected"
    assert select.call_args.kwargs["choices"] == ["1. Project", "2. Project"]
    assert "2. Project" in confirm.call_args.args[0]
    assert click_link.call_args_list == [call(driver, next_page), call(driver, second)]


def test_declining_edit_leaves_project_untouched():
    driver = Mock()
    driver.find_elements.return_value = []
    with (
        patch("src.safari.saved_projects", return_value={"1. Project": Mock()}),
        patch("src.safari.inquirer.select") as select,
        patch("src.safari.click.confirm", return_value=False),
        pytest.raises(click.Abort),
    ):
        select.return_value.execute.return_value = "1. Project"
        safari.select_project(driver)
    driver.execute_script.assert_not_called()


@pytest.mark.parametrize(
    "url, expected",
    [
        (safari.MPC.base_url + "/design/preview.aspx?foo=1&ssid=abc&bar=2", "abc"),
        (safari.MPC.login_url, None),
        ("https://example.org/design/preview.aspx?ssid=abc", None),
    ],
)
def test_wait_for_mpc_editor(url, expected):
    driver = Mock(current_url=url)
    driver.execute_script.return_value = True
    assert safari.editor_ssid(driver) == expected


def test_auto_save_flushes_changes_even_when_last_image_is_unchanged(safari_driver):
    images = Mock(cards_by_id=dict.fromkeys(range(4)))
    images.queue.get.side_effect = [(key, True) for key in images.cards_by_id]
    safari_driver.upload_and_insert_image = Mock(side_effect=[True, True, True, False])
    safari_driver.upload_bar = Mock()
    safari_driver.save_project_to_user_account = Mock()
    safari_driver.upload_and_insert_images(Mock(), images, auto_save_threshold=2)
    assert safari_driver.save_project_to_user_account.call_count == 2


def test_retry_save_preserves_existing_project_name(safari_driver):
    safari_driver.editing_existing_project = True
    safari_driver.status_bar = Mock()
    safari_driver.wait_until_javascript_object_is_defined = Mock()
    safari_driver.execute_javascript = Mock()
    with patch("src.driver.WebDriverWait") as wait, patch("src.utils.inquirer.select") as select:
        wait.return_value.until.side_effect = [TimeoutException(), True]
        select.return_value.execute.return_value = "Retry this action"
        safari_driver.save_project_to_user_account(Mock())
    safari_driver.driver.find_element.assert_not_called()
    safari_driver.driver.refresh.assert_not_called()
    assert safari_driver.execute_javascript.call_args_list == [call("oDesign.setTemporarySave();")] * 2


def test_closed_settings_frame_requires_ready_editor(safari_driver):
    safari_driver.wait_until_javascript_object_is_defined = Mock()
    safari_driver.raw_execute_javascript = Mock(side_effect=NoSuchWindowException())
    safari_driver.set_image_mode(same_image=False)
    safari_driver.driver.switch_to.default_content.assert_called_once()
    assert "uploadId" in safari_driver.driver.execute_script.call_args.args[0]


def test_safari_waits_for_last_slot_when_layout_changes(safari_driver):
    execute = safari_driver.driver.execute_script
    execute.side_effect = [False, True]
    with patch("selenium.webdriver.support.wait.time.sleep"):
        safari_driver.wait_for_image_slots(4)
    assert execute.call_count == 2
    script, last_slot = execute.call_args.args
    assert "getElement3" in script
    assert last_slot == "3"


def test_append_preserves_previous_shared_back():
    incoming = CardImageCollection(cards_by_id={"new": CardImage(slots={0, 1})}, num_slots=2)
    order = Mock(backs=incoming.offset_slots(3))
    order.details.quantity = 5
    driver = Mock(spec=AutofillDriver, driver=Mock())
    driver.raw_execute_javascript.return_value = True
    driver.switch_to_frame.return_value = nullcontext()
    driver.get_pid_of_image_in_slot.return_value = "original"

    AutofillDriver.page_to_backs(driver, order)

    driver.set_image_mode.assert_called_once_with(same_image=False)
    driver.wait_for_image_slots.assert_called_once_with(5)
    driver.insert_image.assert_called_once_with(image=CardImage(slots={1, 2}, name="Cardback", pid="original"))
    assert order.backs.slots() == {3, 4}
