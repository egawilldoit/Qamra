"""Live conversations with Hermes bots, for Qamra.

Every bot has one main chat in Hermes (titled "Bot Chat"), shared by all Hermes
apps. Qamra shows that chat, the reports of the bot's scheduled jobs, and the
bot's other chats, wherever they were started.

Two sources feed an open conversation:
  * the bot's own store, read only. It is the truth, and it is read again when it changes.
  * Hermes's local viewer connection, the one its desktop and terminal apps use.
    It carries the words and steps of a running answer. Without it the chat still
    updates, message by message.

The policy file decides which bots can be read (tier read) and written to (tier operate).
"""

import asyncio
import base64
import json
import os
import re
import socket
import sqlite3
import struct
import time
import unicodedata
from contextlib import suppress
from pathlib import Path
from urllib.parse import quote, urlsplit

from hermes_files import MARK, MAX_FILE, MAX_FILES, Uploads, answered, inline, load_image, sent
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

MAIN_TITLE = "Bot Chat"
CONVERSATION = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
STARTED_HERE = re.compile(r"qamra-[0-9a-f-]{36}\Z")
REQUEST = re.compile(r"[0-9a-f-]{36}\Z")
RUN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
# Not conversations with a person.
INTERNAL = ("cron", "subagent", "curator", "tool", "push", "oneshot", "ega-runner")
MAX_MESSAGE = 12_000
MAX_SHOWN = 20_000
PAGE = 50
REPORTS = 10
FAR = 86_400
WS_PROTOCOL = "hermes-gateway-v1"
HITS = 40
# Messages with attachments are stored as a list of parts behind a zero byte, where text functions stop.
# Only their text parts are read, never the image data.
WORDS = (
    "CASE WHEN substr(CAST(content AS BLOB), 1, 1) = x'00' THEN "
    "(SELECT group_concat(CASE WHEN type = 'object' THEN json_extract(value, '$.text') END, char(10)) FROM json_each("
    "CASE WHEN json_valid(CAST(substr(CAST(content AS BLOB), 7) AS TEXT)) "
    "THEN CAST(substr(CAST(content AS BLOB), 7) AS TEXT) ELSE '[]' END)) "
    "ELSE substr(COALESCE(content, ''), 1, 300000) END")
# Words that joined a running answer are stored inside a note to the model.
JOINED = re.compile(r"\[OUT-OF-BAND USER MESSAGE[^\]]*\](.*?)\[/OUT-OF-BAND USER MESSAGE\]", re.DOTALL)


class Refused(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


class ViewerError(Exception):
    """The viewer connection is gone or never came up. What was sent may still have arrived."""


class ViewerRefused(Exception):
    """Hermes answered no."""


# ------------------------------------------------------------------ the store


def plain(content: str | None) -> str:
    """Stored text as shown."""
    if content is None:
        return "[attachment]"
    skill = re.match(r'\[IMPORTANT: The user has invoked the "([^"\n]{1,80})" skill', content)
    return f"Used the skill {skill[1]}" if skill else content


def message(key: str, mine: bool, text: str, at: float, steps=None, job=None) -> dict:
    files = []
    if mine:
        text, images, files = sent(text)
    else:
        text, images = answered(text)
    return {
        "id": key, "mine": mine, "text": text[:MAX_SHOWN], "at": int(at * 1000),
        "cut": len(text) > MAX_SHOWN, "steps": steps or [], "job": job,
        **({"images": len(images)} if images else {}), **({"files": files} if files else {})}


def fold(char: str) -> str:
    """Letters without case or accents, so "resume" finds "Résumé"."""
    return "".join(part for part in unicodedata.normalize("NFKD", char) if not unicodedata.combining(part)).casefold()


def snippet(text: str, wanted: str) -> dict | None:
    """The words around the first match, or None."""
    if wanted not in fold(text):
        return None
    folded, places = "", []
    for index, char in enumerate(text):
        part = fold(char)
        folded += part
        places += [index] * len(part)
    start = folded.find(wanted)
    if start < 0:
        return None
    first, last = places[start], places[start + len(wanted) - 1] + 1
    begin = max(0, first - 40)
    return {
        "before": ("… " if begin else "") + re.sub(r"\s+", " ", text[begin:first]),
        "match": re.sub(r"\s+", " ", text[first:last]), "after": re.sub(r"\s+", " ", text[last:last + 120])}


def signature(home: Path) -> tuple:
    """Changes whenever the bot's store does."""
    marks = []
    for name in ("state.db", "state.db-wal"):
        with suppress(OSError):
            info = (home / name).stat()
            marks.append((info.st_mtime_ns, info.st_size))
    return tuple(marks)


class Store:
    """Reads one bot's conversations. Nothing here writes."""

    def __init__(self, bridge, bot: str):
        self.bridge = bridge
        self.bot = bot

    def groups(self, db) -> dict[str, list]:
        """The stored sessions of every conversation, newest first."""
        marks = ",".join("?" for _ in INTERNAL)
        rows = db.execute(
            "SELECT id, title, source, chat_id, hidden, archived, pinned, started_at, "
            "COALESCE(last_activity_at, started_at) AS last_at FROM sessions "
            f"WHERE source NOT IN ({marks}) AND (message_count > 0 OR title = ?) "
            "ORDER BY archived, last_at DESC LIMIT 400", (*INTERNAL, MAIN_TITLE)).fetchall()
        # Hermes continues a long or cleared chat in a new row that names the first one as its chat.
        ids = {row["id"] for row in rows}
        groups: dict[str, list] = {}
        for row in rows:
            chat = str(row["chat_id"] or "")
            groups.setdefault(chat if chat.startswith("local-") or chat in ids else row["id"], []).append(row)
        # Live ones come first, so an archived piece never hides the rest of its chat.
        return {
            key: [row for row in pieces if not row["archived"]] or pieces
            for key, pieces in groups.items() if CONVERSATION.match(key)}

    def chats(self, db) -> list[dict]:
        groups = self.groups(db)
        said = self.said(db, [row["id"] for pieces in groups.values() for row in pieces])
        chats = []
        for key, pieces in groups.items():
            first = next((row for row in pieces if row["id"] == key), pieces[0])
            archived = bool(pieces[0]["archived"])
            main = not archived and any(row["title"] == MAIN_TITLE for row in pieces)
            if first["hidden"] and not main:
                continue
            chats.append({
                "id": key, "title": first["title"] or next((row["title"] for row in pieces if row["title"]), None),
                "at": int(pieces[0]["last_at"] * 1000), "main": main,
                "open": not archived and (main or key.startswith("local-") or first["source"] == "api_server"),
                "pinned": bool(first["pinned"]), "archived": archived,
                "asked": sum(said.get(row["id"], (0, 0))[0] for row in pieces),
                "spoke": int(max(said.get(row["id"], (0, 0))[1] for row in pieces) * 1000)})
            if main:
                # Job reports are shown in the main chat.
                newest, _ = self.reports(db, time.time() + FAR, 1)
                chats[-1]["spoke"] = max(chats[-1]["spoke"], *(entry["at"] for entry in newest), 0)
        return sorted(chats, key=lambda chat: (chat["archived"], not chat["main"], not chat["pinned"], -chat["at"]))[:80]

    def pieces(self, conversation: str) -> tuple[list[str], bool]:
        """The sessions behind one chat, the one that names it first, and whether it is the main chat."""
        with self.bridge._read_store(self.bot) as (_, db):
            rows = self.groups(db).get(conversation, [])
        ids = [row["id"] for row in rows]
        if conversation in ids:
            ids.remove(conversation)
            ids.insert(0, conversation)
        return ids, any(row["title"] == MAIN_TITLE for row in rows)

    def said(self, db, ids: list[str]) -> dict[str, tuple[int, float]]:
        """How often a person wrote in each session, and when the bot last answered there."""
        marks = ",".join("?" for _ in ids)
        rows = db.execute(
            "SELECT session_id, COUNT(DISTINCT CASE WHEN role = 'user' THEN timestamp END) AS asked, "
            "MAX(CASE WHEN role = 'assistant' AND tool_calls IS NULL AND content <> '' THEN timestamp END) AS spoke "
            f"FROM messages WHERE session_id IN ({marks}) AND (active = 1 OR compacted = 1) "
            "AND _compressed_summary = 0 AND display_kind IS NULL GROUP BY session_id", ids).fetchall()
        return {row["session_id"]: (row["asked"], row["spoke"] or 0) for row in rows}

    def lineage(self, db, conversation: str) -> list[str]:
        """Every stored piece of one conversation."""
        pieces = set(self.bridge._continuation(db, conversation) or [conversation])
        row = db.execute("SELECT chat_id, archived FROM sessions WHERE id = ?", (conversation,)).fetchone()
        chat = str(row["chat_id"] or "") if row else ""
        if chat and (chat.startswith("local-") or chat == conversation):
            pieces.update(piece["id"] for piece in db.execute(
                "SELECT id FROM sessions WHERE chat_id = ? AND archived = ? LIMIT 100", (chat, row["archived"])))
        return sorted(pieces)

    def spoken(self, db, conversation: str, before: float, since: float = 0) -> tuple[list[dict], bool]:
        """Messages before a time, oldest first. Work between two answers becomes steps of the next one.

        With `since` they are all messages from then on, so a search result joins what is on screen."""
        pieces = self.lineage(db, conversation)
        marks = ",".join("?" for _ in pieces)
        limit = 4000 if since else 400
        # A shortened chat keeps its older messages as compacted, and copies carry the same order.
        rows = db.execute(
            "SELECT MAX(id) AS id, COALESCE(display_order, id) AS place, role, timestamp, "
            f"{WORDS} AS content, display_kind, CASE WHEN display_kind = 'steer' THEN api_content END AS sidecar, "
            "CASE WHEN json_valid(tool_calls) THEN (SELECT group_concat(json_extract(value, '$.function.name'), '|') "
            "FROM json_each(tool_calls)) END AS tools FROM messages "
            f"WHERE session_id IN ({marks}) AND (active = 1 OR compacted = 1) AND _compressed_summary = 0 "
            "AND role IN ('user', 'assistant') AND (display_kind IS NULL OR (display_kind = 'steer' AND role = 'user')) "
            "AND timestamp < ? AND timestamp >= ? "
            "GROUP BY session_id, COALESCE(display_order, id) ORDER BY timestamp DESC, id DESC LIMIT ?",
            (*pieces, before, since, limit)).fetchall()
        messages: list[dict] = []
        steps: list[dict] = []
        last = None
        seen = set()

        def close():
            """Work without a final answer: still going on, or cut short."""
            nonlocal steps, last
            if steps and last is not None:
                note = next((step["text"] for step in reversed(steps) if step["kind"] == "note"), "")
                messages.append({**message(f"w{last['place']}", False, note, last["timestamp"], steps), "open": True})
            steps, last = [], None

        for row in reversed(rows):
            identity = (row["role"], row["timestamp"], row["content"])
            if identity in seen:
                continue
            seen.add(identity)
            if row["display_kind"]:
                joined = JOINED.search(row["content"] or "") or JOINED.search(row["sidecar"] or "")
                if joined:
                    # The answer went on, so its steps stay together.
                    messages.append(message(f"m{row['place']}", True, joined[1].strip(), row["timestamp"]))
                continue
            text = plain(row["content"])
            if row["role"] == "user":
                close()
                if text.strip():
                    messages.append(message(f"m{row['place']}", True, text, row["timestamp"]))
            elif row["tools"]:
                if text.strip():
                    steps.append({"kind": "note", "text": text[:2000]})
                steps.extend({"kind": "step", "tool": tool} for tool in row["tools"].split("|"))
                last = row
            elif text.strip():
                messages.append(message(f"m{row['place']}", False, text, row["timestamp"], steps))
                steps, last = [], None
        close()
        for entry in messages[:-1]:
            entry.pop("open", None)
        if since:
            return messages, True
        return messages[-PAGE:], len(messages) > PAGE or len(rows) == limit

    def reports(self, db, before: float, limit: int = REPORTS, since: float = 0) -> tuple[list[dict], bool]:
        """Answers of the bot's scheduled jobs before a time, oldest first, and whether there are more."""
        rows = db.execute(
            "SELECT s.id, s.title, m.timestamp, substr(m.content, 1, ?) AS content FROM sessions s "
            "JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE session_id = s.id "
            "AND role = 'assistant' AND active = 1 AND tool_calls IS NULL AND trim(COALESCE(content, '')) <> '') "
            "WHERE s.source = 'cron' AND s.end_reason = 'cron_complete' AND m.timestamp < ? AND m.timestamp >= ? "
            # A job that had nothing to say is not a report.
            "AND ltrim(m.content, char(9, 10, 13, 32)) NOT LIKE '[SILENT]%' "
            "ORDER BY m.timestamp DESC LIMIT ?", (MAX_SHOWN + 200, before, since, limit + 1)).fetchall()
        return [
            message(f"j{row['id']}", False, plain(row["content"]), row["timestamp"],
                    job=str(row["title"] or "Scheduled job").rsplit(" · ", 1)[0])
            for row in reversed(rows[:limit])], len(rows) > limit

    def older_reports(self, before: float, since: float = 0) -> dict:
        with self.bridge._read_store(self.bot) as (_, db):
            messages, more = self.reports(db, before, 200 if since else REPORTS, since)
        return {"messages": messages, "more": more or since > 0}

    def search(self, words: str) -> list[dict]:
        """Messages and job reports of this bot that hold the words, newest first."""
        wanted = "".join(fold(char) for char in words)
        with self.bridge._read_store(self.bot) as (_, db):
            names = {chat["id"]: "" if chat["main"] else chat["id"] for chat in self.chats(db)}
            owner = {row["id"]: names[key] for key, pieces in self.groups(db).items() if key in names for row in pieces}
            marks = ",".join("?" for _ in owner)
            rows = db.execute(
                "SELECT MAX(id) AS id, COALESCE(display_order, id) AS place, session_id, role, timestamp, "
                f"{WORDS} AS content FROM messages WHERE session_id IN ({marks}) AND (active = 1 OR compacted = 1) "
                "AND _compressed_summary = 0 AND role IN ('user', 'assistant') AND display_kind IS NULL "
                "AND tool_calls IS NULL GROUP BY session_id, COALESCE(display_order, id) "
                "ORDER BY timestamp DESC, id DESC LIMIT 20000", list(owner)).fetchall()
            reports = self.reports(db, time.time() + FAR, 300)[0] if "" in names.values() else []
        found: dict[tuple, dict] = {}
        for row in rows:
            entry = message(f"m{row['place']}", row["role"] == "user", plain(row["content"]), row["timestamp"])
            if len(found) >= HITS and entry["at"] < min(hit["at"] for hit in found.values()):
                break
            if part := snippet(entry["text"], wanted):
                # Copies of a message: the one the conversation shows is the last here.
                found[(row["role"], row["timestamp"], entry["text"])] = {
                    "conversation": owner[row["session_id"]], "id": entry["id"], "at": entry["at"],
                    "mine": entry["mine"], "job": None, **part}
        hits = list(found.values())
        for entry in reports:
            if part := snippet(entry["text"], wanted):
                hits.append({"conversation": "", "id": entry["id"], "at": entry["at"], "mine": False, "job": entry["job"], **part})
        return sorted(hits, key=lambda hit: -hit["at"])[:HITS]

    def image(self, conversation: str, key: str, number: int) -> str | None:
        """The path of an image that a stored message names."""
        with self.bridge._read_store(self.bot) as (_, db):
            if key[0] == "j":
                row = db.execute(
                    f"SELECT role, {WORDS} AS content FROM messages WHERE session_id = ? AND role = 'assistant' "
                    "AND active = 1 AND tool_calls IS NULL AND trim(COALESCE(content, '')) <> '' "
                    "ORDER BY id DESC LIMIT 1", (key[1:],)).fetchone()
            else:
                if not conversation:
                    conversation = next((chat["id"] for chat in self.chats(db) if chat["main"]), "")
                pieces = self.lineage(db, conversation)
                marks = ",".join("?" for _ in pieces)
                row = db.execute(
                    f"SELECT role, {WORDS} AS content FROM messages WHERE session_id IN ({marks}) "
                    "AND COALESCE(display_order, id) = ? AND role IN ('user', 'assistant') ORDER BY id DESC LIMIT 1",
                    (*pieces, int(key[1:]))).fetchone()
        if row is None or row["content"] is None:
            return None
        paths = sent(row["content"])[1] if row["role"] == "user" else answered(row["content"])[1]
        return paths[number] if number < len(paths) else None

    def spoke(self) -> dict[str, int]:
        """When the bot last said something, by chat. The main chat has the empty name."""
        with self.bridge._read_store(self.bot) as (_, db):
            return {"" if chat["main"] else chat["id"]: chat["spoke"]
                    for chat in self.chats(db) if chat["spoke"] and not chat["archived"]}

    def page(self, conversation: str, before: float | None = None, since: float = 0) -> dict:
        """The latest messages of a conversation, or those before a time. Empty means the main chat."""
        until = before if before is not None else time.time() + FAR
        with self.bridge._read_store(self.bot) as (_, db):
            chats = self.chats(db)
            chat = next((chat for chat in chats if chat["id"] == conversation or (chat["main"] and not conversation)), None)
            if chat is None and conversation and not STARTED_HERE.match(conversation):
                raise Refused(404, "gone")
            current = chat["id"] if chat else conversation
            messages, more = self.spoken(db, current, until, since) if chat else ([], False)
            more_reports = False
            if before is None and (not conversation or (chat and chat["main"])):
                reports, more_reports = self.reports(db, until)
                messages = sorted(messages + reports, key=lambda entry: entry["at"])
        return {
            "conversation": current or None, "open": chat["open"] if chat else True,
            "conversations": chats, "messages": messages, "more": more, "moreReports": more_reports}


# ------------------------------------------------------- the viewer connection


def ask_socket(root: Path, request: dict) -> dict:
    """One question to Hermes's private control socket, which answers its own user only."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
        peer.settimeout(5)
        peer.connect(str(root / "gateway.sock"))
        _, uid, _ = struct.unpack("3i", peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if uid != os.getuid():
            raise ViewerError("foreign socket")
        peer.sendall(json.dumps({"protocol": 1, "id": 1, **request}).encode() + b"\n")
        data = bytearray()
        while b"\n" not in data:
            chunk = peer.recv(65536)
            if not chunk or len(data) > 524_288:
                raise ViewerError("bad answer")
            data.extend(chunk)
    answer = json.loads(data.split(b"\n", 1)[0])
    if not isinstance(answer, dict) or answer.get("ok") is not True or not isinstance(answer.get("result"), dict):
        raise ViewerError("refused")
    return answer["result"]


def viewer_ticket(home: Path) -> tuple[str, str]:
    """The address of the running Hermes and a ticket for one connection to one bot."""
    root = home.parent.parent
    found = ask_socket(root, {"verb": "identify"})
    origin = str(found.get("api_origin") or "")
    if urlsplit(origin).hostname not in ("127.0.0.1", "::1"):
        raise ViewerError("not local")
    profile = next(
        (entry["profile_id"] for entry in found.get("served_profiles") or [] if Path(entry["home"]).resolve() == home.resolve()), None)
    if profile is None:
        raise ViewerError("not served")
    grant = ask_socket(root, {"verb": "session-ticket", "params": {
        "profile_id": profile, "instance_id": found["instance_id"], "purpose": "interactive"}})
    return origin.replace("http", "ws", 1) + "/api/ws", grant["ticket"]


class Viewer:
    """JSON-RPC over one viewer connection. Closing it never stops the bot."""

    def __init__(self, websocket):
        self.websocket = websocket
        self.waiting: dict[int, asyncio.Future] = {}
        self.number = 0

    async def call(self, method: str, **params) -> dict:
        self.number += 1
        number = self.number
        answer = self.waiting[number] = asyncio.get_running_loop().create_future()
        try:
            await self.websocket.send(json.dumps(
                {"jsonrpc": "2.0", "id": number, "method": method, "params": params}))
            return await asyncio.wait_for(answer, 20)
        except (OSError, WebSocketException, TimeoutError) as error:
            raise ViewerError("no answer") from error
        finally:
            self.waiting.pop(number, None)

    async def listen(self, on_event) -> None:
        try:
            async for raw in self.websocket:
                frame = json.loads(raw)
                answer = self.waiting.get(frame.get("id")) if "method" not in frame else None
                if answer is not None and not answer.done():
                    if "error" in frame:
                        answer.set_exception(ViewerRefused(str((frame["error"] or {}).get("message"))[:80]))
                    else:
                        answer.set_result(frame.get("result") or {})
                elif frame.get("method") == "event" and isinstance(frame.get("params"), dict):
                    on_event(frame["params"])
        finally:
            for answer in self.waiting.values():
                if not answer.done():
                    answer.set_exception(ViewerError("closed"))


# ---------------------------------------------------------- one open conversation


class Room:
    """Everyone who has one conversation open shares one store reader and one viewer connection."""

    LINGER = 20

    def __init__(self, bridge, bot: str, home: Path, conversation: str, on_close):
        self.store = Store(bridge, bot)
        self.clean = bridge.wave1.redact
        self.home = home
        self.conversation = conversation
        self.on_close = on_close
        self.listeners: set[asyncio.Queue] = set()
        self.view: dict | None = None
        self.turn: dict | None = None
        # Messages Hermes keeps until the bot is free, in their order.
        self.queue: dict = {"held": False, "items": []}
        # What was sent from here, because Hermes names neither the files nor the words of every waiting message.
        self.sent: dict[str, dict] = {}
        self.viewer: Viewer | None = None
        self.session = ""
        self.seen = 0
        self.attached = asyncio.Event()
        self.nudge = asyncio.Event()
        self.reading = asyncio.Lock()
        self.idle_since = time.monotonic()
        self.held = 0
        self.epoch = None
        self.hurry = 0.0
        self.tasks = [asyncio.create_task(self.watch()), asyncio.create_task(self.follow())]

    # -- the store

    async def refresh(self, ended: dict | None = None, turn: bool = False) -> None:
        """Reads the conversation again and tells the listeners only what is new.

        With `ended` or `turn`, the running answer goes along, so a message and
        the live text it replaces change places at once."""
        async with self.reading:
            try:
                page = await asyncio.to_thread(self.store.page, self.conversation)
            except (self.store.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
                if self.view is None:
                    raise Refused(503, "unreadable") from None
                page = self.view
            old, self.view = self.view, page
            if old is None:
                return
            # Read now, not before the wait: the next answer may have begun.
            extra = {"turn": self.snapshot()} if ended or turn else {}
            if ended:
                extra["ended"] = ended
            before = {entry["id"]: entry for entry in old["messages"]}
            fresh = {entry["id"] for entry in page["messages"]}
            start = next((entry["at"] for entry in page["messages"] if not entry["job"]), 0)
            lost = any(entry["id"] not in fresh and entry["at"] >= start and not entry["job"] and not entry.get("open")
                       for entry in old["messages"])
            if lost or old["conversation"] != page["conversation"]:
                self.tell({**self.picture(), **extra})
                return
            added = [entry for entry in page["messages"] if before.get(entry["id"]) != entry]
            unfinished = any(entry.get("open") for entry in old["messages"])
            if added or extra or unfinished or old["conversations"] != page["conversations"]:
                # An unfinished one is always sent again, because listeners drop it first.
                kept = [entry for entry in page["messages"] if entry.get("open") and entry not in added]
                self.tell({"type": "add", "messages": added + kept, "conversations": page["conversations"], **extra})

    async def watch(self) -> None:
        last = signature(self.home)
        while True:
            await asyncio.sleep(0.8)
            if self.listeners or self.turn or self.held:
                self.idle_since = time.monotonic()
            elif time.monotonic() - self.idle_since > self.LINGER:
                self.close()
                return
            now = signature(self.home)
            if now != last and self.view is not None:
                last = now
                with suppress(Refused):
                    await self.refresh()

    def close(self) -> None:
        self.on_close(self)
        for task in self.tasks:
            task.cancel()

    # -- the listeners

    def tell(self, event: dict) -> None:
        for queue in list(self.listeners):
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                # Too far behind. It connects again and gets the whole picture.
                self.listeners.discard(queue)
                with suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
                queue.put_nowait(None)

    async def join(self) -> asyncio.Queue:
        if self.view is None:
            await self.refresh()
        queue: asyncio.Queue = asyncio.Queue(4000)
        # No await between the snapshot and joining, so nothing is lost or told twice.
        queue.put_nowait(self.picture())
        self.listeners.add(queue)
        return queue

    def picture(self) -> dict:
        return {"type": "page", **self.view, "turn": self.snapshot(), "queue": self.queue}

    def snapshot(self) -> dict | None:
        return json.loads(json.dumps(self.turn)) if self.turn else None

    # -- what waits

    def remember(self, submission: str, text: str, uploads: list[dict]) -> None:
        self.sent[submission] = {"text": text, "files": [entry["name"] for entry in uploads]}
        while len(self.sent) > 100:
            del self.sent[next(iter(self.sent))]

    def line_up(self, state: dict, told: bool = True) -> None:
        items = []
        for row in state["pending"]:
            waits = row.get("status") == "queued" or row.get("steering")
            if not waits or row.get("automation") or row.get("display_kind") == "hidden":
                continue
            submission = str(row.get("input_id") or "")
            text, images, files = sent(str(row.get("text") or ""))
            known = self.sent.get(submission) or {"text": text, "files": files + ["Image"] * len(images)}
            items.append({
                "id": str(row["admission_id"]), "submission": submission, "text": known["text"][:MAX_SHOWN],
                "files": known["files"], "canJoin": "steer" in (row.get("controls") or []), "joining": bool(row.get("steering"))})
        queue = {"held": bool(state.get("queue_held")) and bool(items), "items": items}
        if queue != self.queue:
            self.queue = queue
            if told:
                self.tell({"type": "queue", "queue": queue})

    # -- the running answer

    async def follow(self) -> None:
        """Keeps a viewer connection to the conversation, where Hermes allows one."""
        pause = 1.0
        while True:
            started = time.monotonic()
            try:
                await self.refresh()
                target = self.view["conversation"]
                known = any(chat["id"] == target and chat["open"] for chat in self.view["conversations"])
                if known:
                    await self.attend(target)
            except (ViewerError, ViewerRefused, Refused, WebSocketException, OSError, ValueError, KeyError, TimeoutError) as error:
                print(f"viewer: {type(error).__name__} {str(error)[:80]}", flush=True)
            finally:
                self.viewer = None
                self.attached.clear()
            pause = 1.0 if time.monotonic() - started > 60 else min(pause * 2, 30)
            if time.monotonic() < self.hurry:
                pause = 1.0
            self.nudge.clear()
            with suppress(TimeoutError):
                await asyncio.wait_for(self.nudge.wait(), pause)

    async def attend(self, target: str) -> None:
        url, ticket = await asyncio.to_thread(viewer_ticket, self.home)
        async with connect(
            url, subprotocols=[WS_PROTOCOL, "hermes-gateway-ticket." + ticket], open_timeout=10,
            max_size=8 * 1024 * 1024, proxy=None, ping_interval=None,
        ) as websocket:
            if websocket.subprotocol != WS_PROTOCOL:
                raise ViewerError("protocol")
            viewer = Viewer(websocket)
            early: list[dict] | None = []

            def on_event(event):
                if early is None:
                    self.take(event)
                else:
                    early.append(event)

            listening = asyncio.create_task(viewer.listen(on_event))
            try:
                # Tells Hermes that files are always named with their message, so none is added by itself.
                with suppress(ViewerRefused):
                    await viewer.call("runtime.describe")
                state = await viewer.call("session.resume", session_id=target, omit_messages=True)
                self.session, self.seen, self.epoch = state["stored_session_id"], 0, state["replay_epoch"]
                had, self.turn = self.turn, None
                if isinstance(state.get("pending"), list):
                    self.line_up(state)
                if state.get("running"):
                    self.turn = self.blank(state.get("execution_generation"))
                    back = await viewer.call(
                        "session.events.since", session_id=self.session, replay_epoch=state["replay_epoch"],
                        last_sequence=max(0, int(state["last_sequence"]) - 500))
                    for event in back.get("events") or []:
                        self.take(event, told=False)
                    for prompt in state.get("prompts") or []:
                        self.turn = self.turn or self.blank(prompt.get("execution_generation"))
                        self.turn["ask"] = self.asked(prompt)
                    if self.turn:
                        self.turn["at"] = self.began(self.turn)
                if had or self.turn:
                    await self.refresh(turn=True)
                pending, early = early, None
                for event in pending:
                    self.take(event)
                self.viewer = viewer
                self.attached.set()
                await listening
            finally:
                listening.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await listening

    def blank(self, generation) -> dict:
        return {
            "submission": None, "text": "", "files": [], "at": int(time.time() * 1000), "generation": generation or 0,
            "parts": [], "reply": "", "ask": None}

    def began(self, turn: dict) -> int:
        """When a turn that was already running began, as far as the store knows."""
        mine = [entry for entry in (self.view or {}).get("messages", []) if entry["mine"]]
        if mine and turn["at"] - mine[-1]["at"] < 6 * 3_600_000:
            return mine[-1]["at"]
        return turn["at"]

    def asked(self, prompt: dict) -> dict:
        approval = prompt.get("kind") == "approval"
        return {
            "kind": "approval" if approval else "clarify", "promptId": str(prompt.get("prompt_id") or ""),
            "generation": int(prompt.get("execution_generation") or 0),
            "text": self.clean(str(prompt.get("description" if approval else "question") or "")),
            "command": self.clean(str(prompt.get("command") or "")) if approval else "",
            "choices": [] if approval else [str(choice) for choice in prompt.get("choices") or []]}

    def take(self, event: dict, told: bool = True) -> None:
        """One event of the running answer. Results, usage and model details stay in Hermes."""
        if event.get("replay_epoch") not in (None, self.epoch):
            # Hermes counts from the start again.
            self.epoch, self.seen = event["replay_epoch"], 0
        number = event.get("seq")
        if isinstance(number, int):
            if number <= self.seen:
                return
            self.seen = number
        kind = event.get("type")
        payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
        out: dict | None = None
        if kind == "session.info" and told and isinstance(payload.get("pending"), list):
            self.line_up(payload)
        if kind == "message.start":
            self.turn = self.blank(event.get("execution_generation"))
            submission = self.turn["submission"] = payload.get("user_submission_id")
            if submission in self.sent:
                self.turn.update(self.sent[submission])
            elif not payload.get("display_kind"):
                self.turn["text"], images, files = sent(str(payload.get("user_text") or ""))
                self.turn["files"] = files + ["Image"] * len(images)
            out = {"type": "turn", "turn": self.snapshot()}
        elif kind in ("message.complete", "session.info"):
            if self.turn is None or (kind == "session.info" and payload.get("running") is not False):
                return
            self.turn = None
            if told:
                surface = payload.get("error_surface") if isinstance(payload.get("error_surface"), dict) else {}
                status = {"interrupted": "stopped", "error": "failed"}.get(payload.get("status"), "done")
                error = str(surface.get("message") or payload.get("warning") or "") if status == "failed" else ""
                ended = {"status": status, "error": self.clean(error)[:500], "at": int(time.time() * 1000)}
                self.later(self.refresh(ended=ended))
            return
        elif kind == "session.replay_gap":
            if self.viewer:
                self.later(self.viewer.websocket.close())
            return
        elif kind in ("message.delta", "message.interim", "tool.start", "tool.complete", "approval.request",
                      "clarify.request", "approval.settled", "clarify.settled"):
            if self.turn is None:
                if kind.endswith((".settled", ".complete", ".interim")):
                    return
                self.turn = self.blank(event.get("execution_generation"))
                if told:
                    self.tell({"type": "turn", "turn": self.snapshot()})
            out = self.advance(self.turn, kind, payload)
        if out and told:
            self.tell(out)

    def advance(self, turn: dict, kind: str, payload: dict) -> dict | None:
        if kind == "message.delta":
            text = payload.get("text")
            if not isinstance(text, str) or not text:
                return None
            turn["reply"] += text
            return {"type": "text", "text": text}
        if kind == "message.interim":
            note = turn["reply"] if payload.get("already_streamed") else str(payload.get("text") or turn["reply"])
            turn["reply"] = ""
            if note.strip():
                turn["parts"].append({"kind": "note", "text": note.strip()})
        elif kind == "tool.start":
            if turn["reply"].strip():
                turn["parts"].append({"kind": "note", "text": turn["reply"].strip()})
            turn["reply"] = ""
            turn["parts"].append({
                "kind": "step", "id": str(payload.get("tool_id") or ""), "tool": str(payload.get("name") or ""),
                "detail": self.clean(str(payload.get("context") or ""))[:300], "state": "running"})
        elif kind == "tool.complete":
            wanted = str(payload.get("tool_id") or "")
            for part in reversed(turn["parts"]):
                if part["kind"] == "step" and part["id"] == wanted and part["state"] == "running":
                    part["state"] = "failed" if payload.get("is_error") else "done"
                    break
        elif kind.endswith(".request"):
            turn["ask"] = self.asked({**payload, "kind": kind.split(".")[0]})
        elif turn["ask"] and turn["ask"]["promptId"] == payload.get("prompt_id"):
            turn["ask"] = None
        # Parts are few and small, so they travel whole. Only text grows word by word.
        return {"type": "work", "parts": json.loads(json.dumps(turn["parts"])), "reply": turn["reply"], "ask": turn["ask"]}

    def later(self, work) -> None:
        task = asyncio.create_task(work)
        self.tasks.append(task)
        task.add_done_callback(lambda done: self.tasks.remove(done) if done in self.tasks else None)

    def hasten(self) -> None:
        """Something was just sent, so do not wait long before looking for it."""
        self.hurry = time.monotonic() + 20
        self.nudge.set()

    async def stage(self, uploads: list[dict]) -> tuple[str, dict]:
        """Hands the files to Hermes. Gives the lines for the message and its image attachments."""
        for entry in uploads:
            if entry["staged"]:
                continue
            data = base64.b64encode(entry["data"]).decode()
            if entry["kind"]:
                put = await self.call("image.attach_bytes", content_base64=data, filename=entry["name"])
                entry["staged"] = {"path": put["path"], "mime": put["mime"]}
            else:
                put = await self.call("file.attach", name=entry["name"], data_url=f"data:application/octet-stream;base64,{data}")
                entry["staged"] = put["ref_text"]
        lines = [entry["staged"] for entry in uploads if not entry["kind"]]
        images = [entry["staged"] for entry in uploads if entry["kind"]]
        return f"\n\n{MARK}\n" + "\n".join(lines) if lines else "", {"attachments": images} if images else {}

    async def call(self, method: str, **params) -> dict:
        """An action through the viewer connection, waiting for it to come up if it must."""
        self.held += 1
        try:
            self.hasten()
            try:
                await asyncio.wait_for(self.attached.wait(), 12)
            except TimeoutError:
                raise Refused(503, "unreachable") from None
            viewer = self.viewer
            if viewer is None:
                raise Refused(503, "unreachable")
            try:
                return await viewer.call(method, session_id=self.session, **params)
            except ViewerRefused as error:
                raise Refused(429 if "drain" in str(error) else 409, "busy" if "drain" in str(error) else "refused") from None
            except ViewerError:
                raise Refused(503, "unconfirmed") from None
        finally:
            self.held -= 1


# -------------------------------------------------------------------- the routes


class Chat:
    """GET  /chats                              when each bot last said something, by chat
    GET  /chat/{bot}?conversation=&before=&since=   older messages, with `since` all from then on
    GET  /chat/{bot}?reports=1&before=&since=       older job reports
    GET  /chat/{bot}/search?q=               messages and reports that hold the words
    GET  /chat/{bot}/image?conversation=&message=&n=   an image that a message names
    GET  /chat/{bot}/live?conversation=      Server-Sent Events, the whole picture first
    POST /chat/{bot}                         {conversation, text, files, requestId} -> {conversation, submission}
    POST /chat/{bot}/files?name=             the bytes of one file -> {id, name, image}
    POST /chat/{bot}/queue                   {conversation, action: remove | join | resume, id}
    POST /chat/{bot}/manage                  {conversation, title | pinned | archived}
    POST /chat/{bot}/stop                    {conversation, generation}
    POST /chat/{bot}/respond                 {conversation, kind, promptId, generation, answer}

    An empty conversation is the bot's main chat.
    """

    def __init__(self, bridge):
        self.bridge = bridge
        self.rooms: dict[tuple[str, str], Room] = {}
        self.known: dict[str, tuple[tuple, dict]] = {}
        self.uploads = Uploads()

    def routes(self) -> list[Route]:
        return [
            Route("/chats", self.overview, methods=["GET"]),
            Route("/chat/{bot}", self.guarded(self.read, "read"), methods=["GET"]),
            Route("/chat/{bot}/live", self.guarded(self.live, "read"), methods=["GET"]),
            Route("/chat/{bot}/search", self.guarded(self.search, "read"), methods=["GET"]),
            Route("/chat/{bot}/image", self.guarded(self.image, "read"), methods=["GET"]),
            Route("/chat/{bot}", self.guarded(self.send, "operate"), methods=["POST"]),
            Route("/chat/{bot}/files", self.guarded(self.upload, "operate"), methods=["POST"]),
            Route("/chat/{bot}/queue", self.guarded(self.arrange, "operate"), methods=["POST"]),
            Route("/chat/{bot}/manage", self.guarded(self.manage, "operate"), methods=["POST"]),
            Route("/chat/{bot}/stop", self.guarded(self.stop, "operate"), methods=["POST"]),
            Route("/chat/{bot}/respond", self.guarded(self.respond, "operate"), methods=["POST"]),
        ]

    def guarded(self, handler, tier: str):
        async def endpoint(request):
            try:
                try:
                    bot, home = self.bridge._profile_home(request.path_params["bot"])
                    self.bridge.wave1.authorize(bot, tier)
                except self.bridge.BridgeError:
                    raise Refused(403, "denied") from None
                return await handler(request, bot, home)
            except Refused as refused:
                return JSONResponse({"code": refused.code}, status_code=refused.status)

        return endpoint

    @staticmethod
    async def body(request) -> dict:
        # The guard bounds a declared length, so one must be declared.
        if "content-length" not in request.headers:
            raise Refused(411, "invalid")
        try:
            value = await request.json()
        except ValueError:
            value = None
        if not isinstance(value, dict):
            raise Refused(400, "invalid")
        return value

    @staticmethod
    def conversation(value) -> str:
        if value in (None, ""):
            return ""
        if not isinstance(value, str) or not CONVERSATION.match(value):
            raise Refused(400, "invalid")
        return value

    async def room(self, bot: str, home: Path, conversation: str) -> Room:
        """The open room. The main chat has one room, whether it was asked for by name or not."""
        try:
            page = await asyncio.to_thread(Store(self.bridge, bot).page, conversation)
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        main = any(chat["main"] and chat["id"] == page["conversation"] for chat in page["conversations"])
        key = "" if main else conversation
        room = self.rooms.get((bot, key))
        if room is None:
            def forget(closed: Room):
                if self.rooms.get((bot, key)) is closed:
                    del self.rooms[(bot, key)]

            room = self.rooms[(bot, key)] = Room(self.bridge, bot, home, key, forget)
        room.idle_since = time.monotonic()
        return room

    async def overview(self, request):
        bots = await asyncio.to_thread(self.latest)
        return JSONResponse({"bots": bots})

    def latest(self) -> list[dict]:
        bots = []
        for name in (self.bridge.wave1.policy() or {}).get("allowed_bots") or []:
            # One bot that cannot be read must not hide the others.
            with suppress(self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
                bot, home = self.bridge._profile_home(name)
                self.bridge.wave1.authorize(bot, "read")
                mark = signature(home)
                known = self.known.get(bot)
                if known is None or known[0] != mark:
                    known = self.known[bot] = (mark, Store(self.bridge, bot).spoke())
                bots.append({"bot": bot, "spoke": known[1]})
        return bots

    async def read(self, request, bot, home):
        wanted = self.conversation(request.query_params.get("conversation"))
        before = request.query_params.get("before", "")
        since = request.query_params.get("since", "0")
        if not all(value.isascii() and value.isdigit() and len(value) <= 15 for value in (before, since)):
            raise Refused(400, "invalid")
        try:
            store = Store(self.bridge, bot)
            if request.query_params.get("reports") == "1":
                page = await asyncio.to_thread(store.older_reports, int(before) / 1000, int(since) / 1000)
            else:
                page = await asyncio.to_thread(store.page, wanted, int(before) / 1000, int(since) / 1000)
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        return JSONResponse({"messages": page["messages"], "more": page["more"]})

    async def search(self, request, bot, home):
        words = " ".join(request.query_params.get("q", "").split())
        if not 2 <= len(words) <= 100:
            raise Refused(400, "invalid")
        try:
            hits = await asyncio.to_thread(Store(self.bridge, bot).search, words)
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        return JSONResponse({"hits": hits})

    async def image(self, request, bot, home):
        key, number = request.query_params.get("message", ""), request.query_params.get("n", "")
        if not re.fullmatch(r"m[0-9]{1,15}|j[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", key) or not re.fullmatch(r"[0-9]{1,2}", number):
            raise Refused(400, "invalid")
        wanted = self.conversation(request.query_params.get("conversation"))
        try:
            path = await asyncio.to_thread(Store(self.bridge, bot).image, wanted, key, int(number))
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        found = await asyncio.to_thread(load_image, home, path) if path else None
        if found is None:
            raise Refused(404, "gone")
        return Response(found[0], media_type=found[1])

    async def live(self, request, bot, home):
        room = await self.room(bot, home, self.conversation(request.query_params.get("conversation")))
        queue = await room.join()

        async def frames():
            try:
                while True:
                    try:
                        event = await asyncio.wait_for(queue.get(), 10)
                    except TimeoutError:
                        yield ": wait\n\n"
                        continue
                    if event is None:
                        return
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            finally:
                room.listeners.discard(queue)

        return StreamingResponse(frames(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    async def send(self, request, bot, home):
        body = await self.body(request)
        conversation, text, request_id = (body.get(key) for key in ("conversation", "text", "requestId"))
        conversation = self.conversation(conversation)
        files = body.get("files") or []
        if not (
            isinstance(request_id, str) and REQUEST.match(request_id)
            and isinstance(text, str) and (text.strip() or files) and len(text) <= MAX_MESSAGE
            and isinstance(files, list) and len(files) <= MAX_FILES
            and all(isinstance(key, str) and REQUEST.match(key) for key in files)
        ):
            raise Refused(400, "invalid")
        uploads = self.uploads.find(bot, files)
        if uploads is None:
            raise Refused(409, "files_gone")
        try:
            # A budget is enforced by the bridge's own runs only, so it must not be bypassed here.
            if self.bridge.run_budgets.resolve_budget(bot).get("configured"):
                raise Refused(409, "budget")
        except self.bridge.BridgeError:
            raise Refused(503, "unreadable") from None
        outcome = "error"
        try:
            room = await self.room(bot, home, conversation)
            if room.view is None:
                await room.refresh()
            target = room.view["conversation"]
            if target is None:
                target, problem = await self.bridge._canonical_bot_chat(bot)
                if problem or not target:
                    raise Refused(409, "refused")
                await room.refresh()
            if not room.view["open"]:
                raise Refused(409, "read_only")
            if STARTED_HERE.match(target) or not await asyncio.to_thread(self.is_local, bot, target):
                submission = await self.start_run(bot, target, text, request_id, uploads)
                room.remember(submission, text, uploads)
                room.hasten()
            else:
                lines, attachments = await room.stage(uploads)
                submission = request_id
                room.remember(submission, text, uploads)
                # Hermes recognises a repeated submission ID and does not run it again.
                await room.call("prompt.submit", text=text + lines, submission_id=request_id, **attachments)
            outcome = "started"
        finally:
            self.bridge.wave1.record_audit(bot, "qamra_chat", "operate", outcome=outcome)
        return JSONResponse({"conversation": target, "submission": submission}, status_code=202)

    def is_local(self, bot: str, conversation: str) -> bool:
        try:
            with self.bridge._read_store(bot) as (_, db):
                row = db.execute("SELECT source FROM sessions WHERE id = ?", (conversation,)).fetchone()
        except (self.bridge.BridgeError, sqlite3.Error, OSError):
            raise Refused(503, "unreadable") from None
        return row is not None and row["source"] != "api_server"

    async def start_run(self, bot: str, conversation: str, text: str, request_id: str, uploads: list[dict]) -> str:
        """Chats that began over the Hermes API continue there. It takes images, but no other files."""
        images = [entry for entry in uploads if entry["kind"]]
        documents = [entry for entry in uploads if not entry["kind"]]
        if documents:
            words = inline(documents)
            if words is None:
                raise Refused(409, "text_files_only")
            text += words
        message_input: str | list = text
        if images:
            # The API takes 10 MB, and an image grows by a third on its way.
            if sum(len(entry["data"]) for entry in images) > 7_000_000:
                raise Refused(409, "too_large")
            message_input = [{"role": "user", "content": [
                *([{"type": "text", "text": text}] if text.strip() else []),
                *({"type": "image_url", "image_url": {
                    "url": f"data:{entry['kind']};base64,{base64.b64encode(entry['data']).decode()}"}} for entry in images)]}]
        result = await self.bridge._api(
            bot, "POST", "/v1/runs", payload={"input": message_input, "session_id": conversation},
            request_id=request_id, existing_only=True)
        run_id = result.get("run_id")
        if isinstance(run_id, str) and RUN.match(run_id):
            return run_id
        status = result.get("http_status")
        if status is None:
            known = result.get("code") in ("api_key_missing", "credential_unavailable")
            raise Refused(503, "not_configured" if known else "unconfirmed")
        if status == 429:
            raise Refused(429, "busy")
        raise Refused(503 if status >= 500 else 409, "refused")

    async def upload(self, request, bot, home):
        if "content-length" not in request.headers:
            raise Refused(411, "invalid")
        data = await request.body()
        if not data or len(data) > MAX_FILE:
            raise Refused(400, "invalid")
        return JSONResponse(self.uploads.add(bot, request.query_params.get("name", ""), data), status_code=201)

    async def arrange(self, request, bot, home):
        """Changes what waits. The row must be known to wait, because Hermes would stop one that runs."""
        body = await self.body(request)
        action, wanted = body.get("action"), body.get("id")
        if action not in ("remove", "join", "resume"):
            raise Refused(400, "invalid")
        room = await self.room(bot, home, self.conversation(body.get("conversation")))
        if action == "resume":
            await room.call("prompt.resume_queue")
        elif not any(item["id"] == wanted and not item["joining"] for item in room.queue["items"]):
            raise Refused(409, "started")
        else:
            await room.call("prompt.cancel" if action == "remove" else "prompt.steer_queued", admission_id=wanted)
        self.bridge.wave1.record_audit(bot, "qamra_chat_queue", "operate", outcome="requested")
        return JSONResponse({"ok": True})

    async def manage(self, request, bot, home):
        """Renames, pins or archives a chat. The main chat is found by its name, so it keeps it."""
        body = await self.body(request)
        conversation = self.conversation(body.pop("conversation", None))
        title = body.get("title")
        if not (
            conversation and len(body) == 1
            and (type(body.get("pinned")) is bool or type(body.get("archived")) is bool
                 or (isinstance(title, str) and 0 < len(title.strip()) <= 100))
        ):
            raise Refused(400, "invalid")
        if title is not None:
            body["title"] = " ".join(title.split())
            if body["title"].casefold() == MAIN_TITLE.casefold():
                raise Refused(409, "title")
        try:
            pieces, main = await asyncio.to_thread(Store(self.bridge, bot).pieces, conversation)
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        if not pieces:
            raise Refused(404, "gone")
        if main:
            raise Refused(409, "main")
        for piece in pieces if "archived" in body else pieces[:1]:
            result = await self.bridge._api(
                bot, "PATCH", f"/api/sessions/{quote(piece, safe='')}", payload=body, existing_only=True)
            if "error" in result:
                status = result.get("http_status")
                if status == 400 and title is not None:
                    raise Refused(409, "title")
                raise Refused(503 if status is None or status >= 500 else 409, "unconfirmed" if status is None else "refused")
        self.bridge.wave1.record_audit(bot, "qamra_chat_manage", "operate", outcome="done")
        for (owner, _), room in list(self.rooms.items()):
            if owner == bot:
                room.later(room.refresh())
                room.hasten()
        return JSONResponse({"ok": True})

    async def stop(self, request, bot, home):
        body = await self.body(request)
        if type(body.get("generation")) is not int:
            raise Refused(400, "invalid")
        room = await self.room(bot, home, self.conversation(body.get("conversation")))
        await room.call("session.interrupt", execution_generation=body["generation"])
        self.bridge.wave1.record_audit(bot, "qamra_chat_stop", "operate", outcome="requested")
        return JSONResponse({"ok": True})

    async def respond(self, request, bot, home):
        body = await self.body(request)
        kind, prompt, generation, answer = (body.get(key) for key in ("kind", "promptId", "generation", "answer"))
        if not (
            kind in ("approval", "clarify") and isinstance(prompt, str) and 0 < len(prompt) <= 256
            and type(generation) is int and isinstance(answer, str) and 0 < len(answer) <= MAX_MESSAGE
        ):
            raise Refused(400, "invalid")
        # A lasting permission changes the bot, so it stays a decision in Hermes.
        if kind == "approval" and answer not in ("once", "deny"):
            raise Refused(400, "invalid")
        room = await self.room(bot, home, self.conversation(body.get("conversation")))
        field = "choice" if kind == "approval" else "answer"
        await room.call(f"{kind}.respond", execution_generation=generation, prompt_id=prompt, **{field: answer})
        self.bridge.wave1.record_audit(bot, "qamra_chat_" + kind, "operate", outcome="answered")
        return JSONResponse({"ok": True})
