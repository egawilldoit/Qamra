"""HTTP gateway from Qamra to a local Hermes Bot Hub bridge.

It listens on loopback only and republishes a fixed list of tools: reads, and
the actions the owner can press in Qamra. The bridge applies its own policy file
as well, so a tool must pass both checks. Admin tools, such as creating or
archiving a bot or copying credentials, are never published.

It also serves live conversations under /chat, see hermes_chat.py. They follow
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
import sys
from pathlib import Path

import uvicorn
from hermes_chat import Chat
from hermes_files import MAX_FILE
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations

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
UPLOAD = re.compile(r"/chat/[^/]+/files\Z")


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
        limit = MAX_FILE if UPLOAD.match(scope["path"]) else MAX_BODY_BYTES
        if not length.isdigit() or int(length) > limit:
            return await refuse(send, 413)
        return await self.app(scope, receive, send)


async def refuse(send, status: int) -> None:
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-length", b"0")]})
    await send({"type": "http.response.body", "body": b""})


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
        # An open chat holds one connection for as long as it is on screen.
        # Open chats never end by themselves. The page connects again after a restart.
        timeout_graceful_shutdown=3,
        limit_concurrency=64,
    )


if __name__ == "__main__":
    main()
