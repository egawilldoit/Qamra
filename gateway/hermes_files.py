"""Images and files in bot chats: what a stored message carries, and what is about to be sent."""

import re
import time
import uuid
from pathlib import Path

MAX_FILE = 8 * 1024 * 1024
MAX_FILES = 10
MAX_HELD = 64 * 1024 * 1024
MAX_INLINE = 200_000
KEEP_SECONDS = 3600
IMAGE_ENDINGS = r"(?:png|jpe?g|gif|webp)"

# Written under the owner's words, so the bot reads it and Qamra can fold it away again.
MARK = "Files sent with this message:"
SENT = re.compile(r"(?:^|\n\n)" + re.escape(MARK) + r"\n")
# Hermes writes these around a message with images, for its model.
NOTE = re.compile(r"\[The user (?:sent|attached) an image[\s\S]*?image_url: ([^\n]+?)(?: ~)?\](?:\n\n|$)")
HINTS = re.compile(r"\n\n((?:\[(?:Image|Audio|Video) attached(?: at)?: [^\n]+\]\n?)+)$")
HINT = re.compile(r"\[Image attached at: ([^\n]+)\]")
CAPTIONS = ("What do you see in this image?", "What's in this attachment?")
CONTEXT = re.compile(r"\n+--- (?:Context Warnings|Attached Context) ---\n[\s\S]*")
MEDIA = re.compile(rf"^[ \t]*`?MEDIA:[ \t]*(/[^\n`]+?\.{IMAGE_ENDINGS})`?[ \t]*(?:\n|$)", re.IGNORECASE | re.MULTILINE)


def sniff(data: bytes) -> str | None:
    """The image type by its first bytes. A name proves nothing."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def sent(text: str) -> tuple[str, list[str], list[str]]:
    """The owner's own words, the paths of the images, and the names of the files."""
    images = []
    while note := NOTE.match(text):
        images.append(note[1].strip())
        text = text[note.end():]
    for _ in range(2):
        if hints := HINTS.search(text):
            images += [path.strip() for path in HINT.findall(hints[1])]
            text = text[:hints.start()]
            if text.strip() in CAPTIONS:
                text = ""
        text = CONTEXT.sub("", text)
    files = []
    if mark := SENT.search(text):
        for line in text[mark.end():].split("\n\n", 1)[0].splitlines():
            name = line.strip().removeprefix("@file:").strip("`\"'")
            if name:
                files.append(name.rsplit("/", 1)[-1])
        text = text[:mark.start()]
    return text, images, files


def answered(text: str) -> tuple[str, list[str]]:
    """A bot's words and the images it delivered with them."""
    if "MEDIA:" not in text:
        return text, []
    return MEDIA.sub("", text).strip(), [path.strip() for path in MEDIA.findall(text)]


def load_image(home: Path, name: str) -> tuple[bytes, str] | None:
    """An image a message names, if it lies in the bot's own folder and really is one."""
    try:
        path = Path(name).resolve(strict=True)
        if not path.is_relative_to(home.resolve()) or not path.is_file() or path.stat().st_size > 25 * 1024 * 1024:
            return None
        data = path.read_bytes()
    except (OSError, ValueError, RuntimeError):
        return None
    kind = sniff(data)
    return (data, kind) if kind else None


class Uploads:
    """Files the owner added to a message that is not sent yet. In memory only, and not for long."""

    def __init__(self):
        self.held: dict[str, dict] = {}

    def add(self, bot: str, name: str, data: bytes) -> dict:
        now = time.monotonic()
        self.held = {key: entry for key, entry in self.held.items() if now - entry["at"] < KEEP_SECONDS}
        while self.held and sum(len(entry["data"]) for entry in self.held.values()) + len(data) > MAX_HELD:
            del self.held[next(iter(self.held))]
        name = "".join(char for char in name.replace("\\", "/").rsplit("/", 1)[-1] if char.isprintable()).strip(". ")
        key = str(uuid.uuid4())
        self.held[key] = {
            "bot": bot, "name": name[-100:] or "file", "data": data, "kind": sniff(data), "at": now,
            # Where Hermes put it. A repeated send must name the same place to count as the same.
            "staged": None}
        return {"id": key, "name": self.held[key]["name"], "image": self.held[key]["kind"] is not None}

    def find(self, bot: str, keys: list[str]) -> list[dict] | None:
        found = [self.held.get(key) for key in keys]
        return found if all(entry and entry["bot"] == bot for entry in found) else None


def inline(entries: list[dict]) -> str | None:
    """Text files as part of the message, for chats that take no files. None if one is not text."""
    parts = [f"\n\n{MARK}\n" + "\n".join(entry["name"] for entry in entries)]
    if sum(len(entry["data"]) for entry in entries) > MAX_INLINE:
        return None
    for entry in entries:
        try:
            content = entry["data"].decode("utf-8")
        except UnicodeDecodeError:
            return None
        if "\0" in content:
            return None
        parts.append(f"--- {entry['name']} ---\n{content}")
    return "\n\n".join(parts)
