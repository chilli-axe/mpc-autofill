import logging
import os
from typing import Optional
from urllib.parse import parse_qs, urlsplit

import click
from InquirerPy import inquirer
from selenium.common.exceptions import NoSuchWindowException, TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.remote.webelement import WebElement
from selenium.webdriver.support.expected_conditions import (
    presence_of_element_located,
    staleness_of,
)
from selenium.webdriver.support.ui import WebDriverWait

from src.constants import TargetSites

MPC = TargetSites.MakePlayingCards.value


def page_wait(driver: WebDriver) -> WebDriverWait:
    # Safari can report a missing window while MPC replaces the document.
    return WebDriverWait(driver, 30, ignored_exceptions=(NoSuchWindowException,))


def click_link(driver: WebDriver, link: WebElement) -> None:
    # Safari WebDriver clicks can leave MPC's JavaScript links inactive.
    driver.execute_script("arguments[0].click()", link)  # type: ignore[no-untyped-call]


def signed_in(driver: WebDriver) -> bool:
    return bool(
        driver.execute_script(  # type: ignore[no-untyped-call]
            "return location.origin === arguments[0] && Array.from(document.links).some(a => a.href === arguments[1])",
            MPC.base_url,
            MPC.logout_url,
        )
    )


def sign_in(driver: WebDriver) -> None:
    if signed_in(driver):
        return
    if os.getenv("SE_DEBUG"):
        raise click.ClickException("Disable SE_DEBUG before entering credentials.")
    logging.getLogger("selenium").setLevel(logging.WARNING)

    driver.get(MPC.login_url)
    if signed_in(driver):
        return
    if driver.current_url != MPC.login_url:
        raise click.ClickException("Safari did not reach the MakePlayingCards login page.")

    email = driver.find_element(By.ID, "txt_email")
    password = driver.find_element(By.ID, "txt_password")
    submit = driver.find_element(By.CSS_SELECTOR, ".bn_login a")
    if not driver.execute_script(  # type: ignore[no-untyped-call]
        "return arguments[0].form.action === location.href && arguments[1].type === 'password' "
        "&& arguments[1].form === arguments[0].form",
        email,
        password,
    ):
        raise click.ClickException("The MakePlayingCards login form has changed.")

    click.echo("Sign in to www.makeplayingcards.com. Leave the Safari window untouched.")
    email.send_keys(click.prompt("MPC email"))
    password.send_keys(click.prompt("MPC password", hide_input=True))
    click_link(driver, submit)
    try:
        page_wait(driver).until(signed_in)
    except TimeoutException:
        raise click.ClickException(
            "Sign-in was not confirmed. Check your details or any required verification."
        ) from None


def editor_ssid(driver: WebDriver) -> Optional[str]:
    current_url = driver.current_url
    if not current_url.startswith(MPC.base_url + "/"):
        return None
    ssid = parse_qs(urlsplit(current_url).query).get("ssid", [None])[0]
    if ssid and driver.execute_script(  # type: ignore[no-untyped-call]
        "return document.readyState === 'complete' && typeof window.oTrackerBar?.setFlow === 'function'"
    ):
        return ssid
    return None


def saved_projects(driver: WebDriver) -> dict[str, WebElement]:
    if driver.current_url.split("?")[0] != MPC.saved_projects_url or not signed_in(driver):
        raise click.ClickException("Sign in to MakePlayingCards to access saved projects.")
    page_wait(driver).until(
        presence_of_element_located((By.CSS_SELECTOR, "#divTemporaryBox .bmbox, #divTemporaryBox .notitem"))
    )
    rows = driver.execute_script(  # type: ignore[no-untyped-call]
        """
        const box = document.querySelector('#divTemporaryBox');
        if (box.querySelector('.notitem')) return [];
        return [...box.querySelectorAll('.bmbox')].map(row => [
            row.querySelector('.bmname').innerText,
            row.querySelector('.productremark')?.innerText,
            row.querySelector('.bmdate')?.innerText,
            row.querySelector('.bn_project_continue a')
        ]);
        """
    )
    if not rows:
        raise click.ClickException("No saved projects found. Choose Create a new project instead.")
    projects = {}
    for index, (name, product, date, link) in enumerate(rows, start=1):
        if link:
            label = " — ".join(" ".join(text.split()) for text in (name, product, date) if text)
            projects[f"{index}. {label}"] = link
    return projects


def select_project(driver: WebDriver) -> str:
    while True:
        projects = saved_projects(driver)
        pages = {
            f"{link.text.title()} page": link
            for link in driver.find_elements(By.CSS_SELECTOR, "#Pager1 a:not([disabled])")
            if link.text.lower() in ("previous", "next")
        }
        if not projects and not pages:
            raise click.ClickException("No editable projects found on this page.")
        choice = inquirer.select(
            message="Which saved project would you like to edit?", choices=[*projects, *pages]
        ).execute()
        if choice in projects:
            break
        click_link(driver, pages[choice])
        page_wait(driver).until(staleness_of(pages[choice]))

    if not click.confirm(f"Edit {choice}? This can replace existing cards.", default=False):
        raise click.Abort()
    click_link(driver, projects[choice])
    try:
        return page_wait(driver).until(editor_ssid)
    except TimeoutException:
        raise click.ClickException("The selected project did not open in the card editor.") from None
