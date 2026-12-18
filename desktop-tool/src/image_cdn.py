import threading
from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Optional
from urllib.parse import quote

import requests

from src.logging import logger

thread_local = threading.local()


@dataclass(frozen=True)
class ImagePostProcessingConfig:
    max_dpi: int = 800
    jpeg_quality: int = 95


def download_cdn_image(drive_id: str, original: Path, config: ImagePostProcessingConfig) -> Optional[Path]:
    directory = original.parent / f"{config.max_dpi}dpi-q{config.jpeg_quality}"
    jpeg = directory / original.with_suffix(".jpg").name
    png = directory / original.with_suffix(".png").name
    for path in (jpeg, png):
        if path.is_file() and path.stat().st_size:
            return path

    if not hasattr(thread_local, "session"):
        thread_local.session = requests.Session()
    try:
        response = thread_local.session.get(
            f"https://cdn.mpcautofill.com/images/google_drive/full/{quote(drive_id, safe='')}.jpg",
            params={"dpi": config.max_dpi, "jpgQuality": config.jpeg_quality},
            timeout=(5, 30),
        )
        response.raise_for_status()
    except requests.RequestException as exc:
        logger.warning(f"CDN request failed for {drive_id}: {exc}. Trying Google Drive.")
        return None

    data = response.content
    if data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
        path = jpeg
    elif data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB`\x82"):
        path = png
    else:
        logger.warning(f"Invalid CDN image for {drive_id}. Trying Google Drive.")
        return None

    directory.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=directory, delete=False) as download:
        download.write(data)
    Path(download.name).replace(path)
    return path
