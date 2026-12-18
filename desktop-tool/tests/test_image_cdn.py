from io import BytesIO
from pathlib import Path
from unittest.mock import Mock

import pytest
import requests
from PIL import Image

from src import image_cdn, order
from src.image_cdn import ImagePostProcessingConfig, download_cdn_image
from src.order import CardImage, CardImageCollection


@pytest.fixture
def session(monkeypatch):
    session = Mock()
    monkeypatch.setattr(image_cdn.thread_local, "session", session, raising=False)
    return session


def image_bytes(format):
    buffer = BytesIO()
    Image.new("RGB", (10, 10)).save(buffer, format=format)
    return buffer.getvalue()


def test_cdn_download_preserves_bytes_and_uses_settings_cache(tmp_path, session):
    original = tmp_path / "Card (id).png"
    jpeg = image_bytes("JPEG")
    session.get.return_value.content = jpeg
    config = ImagePostProcessingConfig()
    path = download_cdn_image("id", original, config)
    assert path.suffix == ".jpg"
    assert path.read_bytes() == jpeg
    assert not original.exists()
    assert download_cdn_image("id", original, config) == path
    session.get.assert_called_once_with(
        "https://cdn.mpcautofill.com/images/google_drive/full/id.jpg",
        params={"dpi": 800, "jpgQuality": 95},
        timeout=(5, 30),
    )
    for settings in (ImagePostProcessingConfig(600, 95), ImagePostProcessingConfig(800, 90)):
        assert download_cdn_image("id", original, settings) != path
        assert session.get.call_args.kwargs["params"] == {"dpi": settings.max_dpi, "jpgQuality": settings.jpeg_quality}
    assert session.get.call_count == 3


def test_cdn_can_return_png_at_quality_100(tmp_path, session):
    png = image_bytes("PNG")
    session.get.return_value.content = png
    path = download_cdn_image("id", tmp_path / "Card.png", ImagePostProcessingConfig(800, 100))
    assert path.suffix == ".png"
    assert path.read_bytes() == png


def test_append_during_download_uses_converted_path(tmp_path, session):
    session.get.return_value.content = image_bytes("JPEG")
    card = CardImage(drive_id="id", file_path=str(tmp_path / "Card.png"), slots={0})
    images = CardImageCollection(cards_by_id={"id": card})
    appended = images.offset_slots(4).truncate()
    card.download_image(images.queue, Mock(), ImagePostProcessingConfig())
    result = appended.next_download()
    assert result.slots == {4}
    assert result.file_path == card.file_path
    assert result.file_path.endswith(".jpg")
    assert result.file_exists()


@pytest.mark.parametrize(
    "failure", [requests.Timeout(), requests.HTTPError(), b"<html>error</html>", b"", b"\xff\xd8\xff"]
)
def test_cdn_failure_falls_back_to_original(tmp_path, session, monkeypatch, failure):
    original = tmp_path / "Card.png"
    png = image_bytes("PNG")
    if isinstance(failure, requests.HTTPError):
        session.get.return_value.raise_for_status.side_effect = failure
    elif isinstance(failure, requests.Timeout):
        session.get.side_effect = failure
    else:
        session.get.return_value.content = failure

    def download_original(drive_id, file_path):
        assert drive_id == "id"
        assert Path(file_path) == original
        original.write_bytes(png)
        return True

    monkeypatch.setattr(order, "download_google_drive_file", download_original)
    card = CardImage(drive_id="id", file_path=str(original))
    images = CardImageCollection(cards_by_id={"id": card})
    card.download_image(images.queue, Mock(), ImagePostProcessingConfig())
    assert images.next_download() is card
    assert original.read_bytes() == png
    assert list(tmp_path.iterdir()) == [original]


def test_disabled_processing_bypasses_cdn(tmp_path, session, monkeypatch):
    original = tmp_path / "Card.png"
    drive = Mock(return_value=False)
    monkeypatch.setattr(order, "download_google_drive_file", drive)
    card = CardImage(drive_id="id", file_path=str(original))
    images = CardImageCollection(cards_by_id={"id": card})
    card.download_image(images.queue, Mock(), None)
    session.get.assert_not_called()
    drive.assert_called_once_with("id", str(original))
    assert images.next_download() is None
