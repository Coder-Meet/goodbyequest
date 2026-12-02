"""POST /api/chat/upload: what it refuses, and the malformed PDF through the whole app (B-18).

tests/hotfix/test_h8_pdf_upload.py covers the child process and the PDF
notes; these cover the checks added here: GIF is refused (Gemini reads none),
an image must be what its bytes say, and an empty file is refused.
"""

import base64
import time
import types

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from coursematch.api import chat, pdf_extract
from coursematch.api.deps import get_current_user

USER = types.SimpleNamespace(id=7)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 16


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(chat.router)
    app.dependency_overrides[get_current_user] = lambda: USER
    with TestClient(app) as test_client:
        yield test_client


def upload(client, name: str, data: bytes):
    return client.post("/api/chat/upload", files={"file": (name, data, "application/octet-stream")})


def test_a_gif_is_refused(client):
    response = upload(client, "meme.gif", b"GIF89a" + b"\x00" * 16)
    assert response.status_code == 400 and "Unsupported file type: .gif" in response.json()["detail"]


@pytest.mark.parametrize(("name", "data", "media_type"), [
    ("screenshot.png", PNG, "image/png"),
    ("photo.jpeg", JPEG, "image/jpeg"),
    ("photo.webp", WEBP, "image/webp"),
    ("renamed.png", JPEG, "image/jpeg"),  # the type comes from the bytes, not from the name
])
def test_an_image_is_sent_back_as_the_type_its_bytes_have(client, name, data, media_type):
    body = upload(client, name, data).json()
    assert body["context"] == f"data:{media_type};base64,{base64.b64encode(data).decode()}"
    assert body["file_type"] == "image"


@pytest.mark.parametrize("data", [b"<html>not an image</html>", b"%PDF-1.4\n%\xe2\xe3", b"GIF89a" + b"\x00" * 8])
def test_a_file_that_is_not_the_image_its_name_says_is_refused(client, data):
    response = upload(client, "screenshot.png", data)
    assert response.status_code == 400 and response.json()["detail"] == "This file is not a PNG, JPEG or WEBP image."


@pytest.mark.parametrize("name", ["empty.pdf", "empty.png"])
def test_an_empty_file_is_refused(client, name):
    response = upload(client, name, b"")
    assert response.status_code == 400 and response.json()["detail"] == "The file is empty."


def test_a_file_over_the_size_limit_is_refused(client):
    response = upload(client, "huge.png", PNG + b"\x00" * chat.MAX_FILE_SIZE)
    assert response.status_code == 413


def looping_pdf() -> bytes:
    """The CVE-2023-36464 input (about 580 bytes): a content stream that ends inside a comment."""
    stream = b"BT /F1 12 Tf 72 720 Td (Hello) Tj ET %"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>"
         b" /Contents 5 0 R >>"),
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def test_the_malformed_pdf_gets_a_clean_answer_within_the_timeout_through_the_app(
        api_client, signed_in_user, monkeypatch):
    monkeypatch.setattr(pdf_extract, "PDF_EXTRACT_TIMEOUT_SECONDS", 2.0)
    data = looping_pdf()
    assert 560 <= len(data) <= 600

    started = time.monotonic()
    response = api_client.post("/api/chat/upload", files={"file": ("transcript.pdf", data, "application/pdf")})

    assert response.status_code == 200 and time.monotonic() - started < 2.0 + 5.0
    assert response.json()["extraction_status"] == "timeout"
    assert "took too long" in response.json()["context"]
    assert "NOT seen any of its contents" in response.json()["context"]
