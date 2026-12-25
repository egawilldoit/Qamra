"""HTTP gateway from Qamra to a local Hermes Bot Hub bridge.

It listens on loopback only and republishes a fixed list of tools: reads, and
the actions the owner can press in Qamra. The bridge applies its own policy file
as well, so a tool must pass both checks. Admin tools, such as creating or
archiving a bot or copying credentials, are never published.

It also serves live conversations under /chat, see the Chat class. They follow
the same policy file, and Hermes keeps the conversation, not this gateway.

Environment:
  HERMES_BRIDGE_DIR         Directory that contains the bridge's bridge.py.
  HERMES_BRIDGE_POLICY      Policy file, see policy.example.json.
  QAMRA_GATEWAY_TOKEN_FILE  File with the bearer token (32 characters or more).
  QAMRA_GATEWAY_HOST        Host header that Qamra sends. Default hermes-gateway.internal.
  QAMRA_GATEWAY_PORT        Loopback port. Default 8765.
"""

import hmac
import importlib
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from urllib.parse import quote

import httpx
import uvicorn
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

# evaluate_alerts is left out on purpose: evaluating alerts can write.
READS = ("list_bots", "get_bot_status", "list_bot_jobs", "list_incidents")
ACTIONS = (
    "ask_bot",
    "run_bot_job",
    "pause_bot_job",
    "resume_bot_job",
    "retry_job_delivery",
    "pause_bot",
    "resume_bot",
)
TIERS = {"read", "operate"}
POLICY_KEYS = {"allowed_bots", "allowed_tiers", "allowed_models", "allowed_destinations"}
MAX_BODY_BYTES = 64 * 1024

# Only conversations that Qamra started can be listed, read or continued.
CONVERSATION = re.compile(r"qamra-[0-9a-f-]{36}\Z")
RUN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
REQUEST = re.compile(r"[0-9a-f-]{36}\Z")
MAX_MESSAGE = 12_000
MAX_SHOWN = 20_000
ENDED = {"completed", "failed", "cancelled", "interrupted"}


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"{name} is required")
    return value


def read_token() -> bytes:
    token = Path(required("QAMRA_GATEWAY_TOKEN_FILE")).read_text(encoding="utf-8").strip()
    if len(token) < 32:
        sys.exit("The gateway token must have at least 32 characters")
    return token.encode()


def check_policy() -> None:
    """Refuse to start unless the bridge itself keeps admin tools out of reach."""
    policy = json.loads(Path(required("HERMES_BRIDGE_POLICY")).read_text(encoding="utf-8"))
    tiers = policy.get("allowed_tiers")
    if not isinstance(tiers, list) or "read" not in tiers or not set(tiers) <= TIERS:
        sys.exit("allowed_tiers must be a list with read, and optionally operate")
    if not policy.get("allowed_bots"):
        sys.exit("The policy must name allowed_bots")
    if set(policy) - POLICY_KEYS:
        sys.exit("The policy may only contain " + ", ".join(sorted(POLICY_KEYS)))


class Guard:
    """Check the bearer token and body size before the MCP application runs."""

    def __init__(self, app, token: bytes):
        self.app = app
        self.expected = b"Bearer " + token

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        if scope["type"] != "http":
            return None
        headers = scope["headers"]
        supplied = [value for key, value in headers if key == b"authorization"]
        if len(supplied) != 1 or not hmac.compare_digest(supplied[0], self.expected):
            return await refuse(send, 401)
        length = next((value for key, value in headers if key == b"content-length"), b"0")
        if not length.isdigit() or int(length) > MAX_BODY_BYTES:
            return await refuse(send, 413)
        return await self.app(scope, receive, send)


async def refuse(send, status: int) -> None:
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-length", b"0")]})
    await send({"type": "http.response.body", "body": b""})


class Refused(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


class Chat:
    """One lasting conversation per bot, with the answer streamed while it is written.

    GET  /chat/{bot}?conversation=            conversations, messages and a run in progress
    POST /chat/{bot}                          {conversation, text, requestId} -> {runId}
    GET  /chat/{bot}/runs/{run}/events?after= Server-Sent Events, resumable by number
    POST /chat/{bot}/runs/{run}/stop
    POST /chat/{bot}/runs/{run}/respond       {kind, promptId, generation, answer}
    """

    def __init__(self, bridge):
        self.bridge = bridge
        # Bot to its latest run from here. A restart only loses the way back to a running answer.
        self.running: dict[str, dict] = {}

    def routes(self) -> list[Route]:
        run = "/chat/{bot}/runs/{run}"
        return [
            Route("/chat/{bot}", self.guarded(self.read, "read"), methods=["GET"]),
            Route("/chat/{bot}", self.guarded(self.send, "operate"), methods=["POST"]),
            Route(run + "/events", self.guarded(self.events, "read"), methods=["GET"]),
            Route(run + "/stop", self.guarded(self.stop, "operate"), methods=["POST"]),
            Route(run + "/respond", self.guarded(self.respond, "operate"), methods=["POST"]),
        ]

    def guarded(self, handler, tier: str):
        async def endpoint(request):
            try:
                try:
                    bot, home = self.bridge._profile_home(request.path_params["bot"])
                    self.bridge.wave1.authorize(bot, tier)
                except self.bridge.BridgeError:
                    raise Refused(403, "denied") from None
                run = request.path_params.get("run")
                if run is not None and not RUN.match(run):
                    raise Refused(400, "invalid")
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

    async def call(self, bot: str, method: str, path: str, payload=None, request_id: str = "") -> dict:
        result = await self.bridge._api(
            bot, method, path, payload=payload, request_id=request_id, existing_only=True)
        if "error" not in result or result.get("run_id"):
            return result
        status = result.get("http_status")
        if status is None:
            # No answer: the request may still have arrived.
            known = result.get("code") in ("api_key_missing", "credential_unavailable")
            raise Refused(503, "not_configured" if known else "unconfirmed")
        if status == 404:
            raise Refused(404, "gone")
        if status == 429:
            raise Refused(429, "busy")
        raise Refused(503 if status >= 500 else 409, "refused")

    def conversations(self, bot: str) -> list[dict]:
        with self.bridge._read_store(bot) as (_, db):
            rows = db.execute(
                "SELECT id, title, started_at FROM sessions WHERE source = 'api_server' AND archived = 0 "
                "AND id LIKE 'qamra-%' ORDER BY started_at DESC LIMIT 30").fetchall()
        return [
            {"id": row["id"], "title": row["title"], "at": int(row["started_at"] * 1000)}
            for row in rows if CONVERSATION.match(row["id"])
        ]

    def messages(self, bot: str, conversation: str) -> list:
        """The latest messages, oldest first. Tool output and Hermes's own notes are left out."""
        with self.bridge._read_store(bot) as (_, db):
            lineage = self.bridge._continuation(db, conversation) or []
            marks = ",".join("?" for _ in lineage)
            rows = db.execute(
                f"SELECT role, substr(content, 1, ?) AS content, timestamp FROM messages "
                f"WHERE session_id IN ({marks}) AND active = 1 AND role IN ('user', 'assistant') "
                "AND display_kind IS NULL AND trim(content) <> '' ORDER BY id DESC LIMIT 100",
                (MAX_SHOWN + 1, *lineage)).fetchall()
        return rows[::-1]

    async def read(self, request, bot, home):
        wanted = request.query_params.get("conversation", "")
        if wanted and not CONVERSATION.match(wanted):
            raise Refused(400, "invalid")
        running = await self.current(bot)
        try:
            known = self.conversations(bot)
            current = wanted or (running["conversation"] if running else known[0]["id"] if known else "")
            rows = self.messages(bot, current) if any(row["id"] == current for row in known) else []
        except (self.bridge.BridgeError, sqlite3.Error, OSError, ValueError):
            raise Refused(503, "unreadable") from None
        messages = []
        seen = set()
        for row in rows:
            # Hermes copies recent messages when it shortens a long conversation.
            identity = (row["role"], row["timestamp"], row["content"])
            if identity in seen:
                continue
            seen.add(identity)
            messages.append({
                "mine": row["role"] == "user",
                "text": row["content"][:MAX_SHOWN],
                "at": int(row["timestamp"] * 1000) if row["timestamp"] else None,
                "cut": len(row["content"]) > MAX_SHOWN,
            })
        return JSONResponse({
            "conversation": current or None,
            "conversations": known,
            "messages": messages,
            "running": running if running and running["conversation"] == current else None,
        })

    async def current(self, bot: str) -> dict | None:
        """The run in progress, after asking Hermes whether it still is."""
        run = self.running.get(bot)
        if run is None:
            return None
        try:
            status = (await self.call(bot, "GET", "/v1/runs/" + quote(run["runId"], safe=""))).get("status")
        except Refused as refused:
            if refused.code != "gone":
                return run
            status = "failed"
        if status in ENDED:
            self.forget(bot, run["runId"])
            return None
        return run

    def forget(self, bot: str, run_id: str) -> None:
        if self.running.get(bot, {}).get("runId") == run_id:
            del self.running[bot]

    async def send(self, request, bot, home):
        body = await self.body(request)
        conversation, text, request_id = (body.get(key) for key in ("conversation", "text", "requestId"))
        if not (
            isinstance(conversation, str) and CONVERSATION.match(conversation)
            and isinstance(request_id, str) and REQUEST.match(request_id)
            and isinstance(text, str) and text.strip() and len(text) <= MAX_MESSAGE
        ):
            raise Refused(400, "invalid")
        try:
            # A budget is enforced by the bridge's own runs only, so it must not be bypassed here.
            if self.bridge.run_budgets.resolve_budget(bot).get("configured"):
                raise Refused(409, "budget")
        except self.bridge.BridgeError:
            raise Refused(503, "unreadable") from None
        outcome = "error"
        try:
            # Hermes recognises a repeated request ID and returns the first run again.
            result = await self.call(
                bot, "POST", "/v1/runs", {"input": text, "session_id": conversation}, request_id)
            run_id = result.get("run_id")
            if not isinstance(run_id, str) or not RUN.match(run_id):
                raise Refused(503, "unconfirmed")
            outcome = "started"
        finally:
            self.bridge.wave1.record_audit(bot, "qamra_chat", "operate", outcome=outcome)
        self.running[bot] = {
            "runId": run_id, "conversation": conversation, "text": text, "at": int(time.time() * 1000)}
        return JSONResponse({"runId": run_id}, status_code=202)

    async def stop(self, request, bot, home):
        run = quote(request.path_params["run"], safe="")
        result = await self.call(bot, "POST", f"/v1/runs/{run}/stop")
        self.bridge.wave1.record_audit(bot, "qamra_chat_stop", "operate", outcome="requested")
        return JSONResponse({"status": str(result.get("status") or "stopping")})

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
        run = quote(request.path_params["run"], safe="")
        field = "choice" if kind == "approval" else "answer"
        await self.call(bot, "POST", f"/v1/runs/{run}/{kind}", {
            "request_id": prompt, "execution_generation": generation, field: answer})
        self.bridge.wave1.record_audit(bot, "qamra_chat_" + kind, "operate", outcome="answered")
        return JSONResponse({"ok": True})

    async def events(self, request, bot, home):
        after = request.query_params.get("after", "")
        if after and not after.isdigit():
            raise Refused(400, "invalid")
        run_id = request.path_params["run"]
        key = self.bridge._existing_key(home)
        if not self.bridge._usable_key(key):
            raise Refused(503, "not_configured")
        # Hermes sends a comment every 10 seconds, so 30 silent ones mean a lost connection.
        client = httpx.AsyncClient(timeout=httpx.Timeout(10, read=30), trust_env=False)
        try:
            upstream = await client.send(
                client.build_request(
                    "GET",
                    f"{self.bridge.API}/p/{quote(bot, safe='')}/v1/runs/{quote(run_id, safe='')}/events",
                    headers={"Authorization": f"Bearer {key}"},
                    params={"last_seq": after} if after else None,
                ),
                stream=True,
            )
        except httpx.HTTPError:
            await client.aclose()
            raise Refused(503, "unreachable") from None
        if upstream.status_code != 200:
            await client.aclose()
            raise Refused(404 if upstream.status_code == 404 else 503, "gone")

        async def frames():
            try:
                yield ": open\n\n"
                async for line in upstream.aiter_lines():
                    if line.startswith(":"):
                        yield ": wait\n\n"
                    elif line.startswith("data:"):
                        source = json.loads(line[5:])
                        event = self.translate(source)
                        if event is None:
                            continue
                        number = f"id: {source['seq']}\n" if "seq" in source else ""
                        yield f"{number}data: {json.dumps(event, ensure_ascii=False)}\n\n"
                        if event["type"] == "end":
                            self.forget(bot, run_id)
                            return
            except (httpx.HTTPError, ValueError):
                return  # Qamra continues after the last number it saw.
            finally:
                await client.aclose()

        return StreamingResponse(frames(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    def translate(self, event: dict) -> dict | None:
        """Only what Qamra draws. Tool results, usage and model details stay in Hermes."""
        name = event.get("event")
        clean = self.bridge.wave1.redact
        if name == "message.delta":
            return {"type": "text", "text": str(event.get("delta") or "")}
        if name == "tool.started":
            return {
                "type": "step", "id": str(event.get("tool_call_id") or event.get("seq")),
                "tool": str(event.get("tool") or ""), "detail": clean(str(event.get("preview") or ""))[:300]}
        if name == "tool.completed":
            return {
                "type": "step-end", "id": str(event.get("tool_call_id") or ""),
                "tool": str(event.get("tool") or ""), "failed": bool(event.get("error"))}
        if name in ("approval.request", "clarify.request"):
            approval = name == "approval.request"
            return {
                "type": "ask", "kind": "approval" if approval else "clarify",
                "promptId": str(event.get("prompt_id") or event.get("request_id") or ""),
                "generation": event.get("execution_generation"),
                "text": clean(str(event.get("description" if approval else "question") or "")),
                "command": clean(str(event.get("command") or "")) if approval else "",
                "choices": [] if approval else [str(choice) for choice in event.get("choices") or []]}
        if name in ("approval.settled", "clarify.settled", "approval.responded"):
            return {"type": "asked"}
        if name == "run.queued":
            return {"type": "queued"}
        status = name[4:] if isinstance(name, str) and name.startswith("run.") else ""
        if status in ENDED:
            return {
                "type": "end", "status": status, "text": str(event.get("output") or ""),
                "error": clean(str(event.get("error") or ""))[:500]}
        return None


def build_app(host: str, port: int):
    sys.path.insert(0, required("HERMES_BRIDGE_DIR"))
    bridge = importlib.import_module("bridge")
    server = MCPServer("Qamra Hermes gateway")
    for name in READS + ACTIONS:
        annotations = ToolAnnotations(read_only_hint=name in READS)
        # These are the bridge's governed functions, so its policy still applies.
        server.tool(name=name, annotations=annotations, structured_output=False)(getattr(bridge, name))
    app = server.streamable_http_app(
        streamable_http_path="/mcp",
        json_response=True,
        stateless_http=True,
        # Also covers chunked bodies, which carry no length for the guard to check.
        max_request_body_size=MAX_BODY_BYTES,
        host="127.0.0.1",
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=[host, f"{host}:{port}"],
            allowed_origins=[],
        ),
    )
    app.router.routes.extend(Chat(bridge).routes())
    return app


def main() -> None:
    check_policy()
    token = read_token()
    host = os.environ.get("QAMRA_GATEWAY_HOST", "hermes-gateway.internal")
    port = int(os.environ.get("QAMRA_GATEWAY_PORT", "8765"))
    uvicorn.run(
        Guard(build_app(host, port), token),
        host="127.0.0.1",
        port=port,
        access_log=False,
        server_header=False,
        # An open answer holds one connection for as long as the bot writes.
        limit_concurrency=32,
    )


if __name__ == "__main__":
    main()
