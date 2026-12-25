"""Read-only HTTP gateway from Qamra to a local Hermes Bot Hub bridge.

It listens on loopback only and republishes exactly four read tools. The bridge
applies its own policy file as well, so a tool must pass both checks. Nothing
here can start, stop, message, approve or schedule anything.

Environment:
  HERMES_BRIDGE_DIR         Directory that contains the bridge's bridge.py.
  HERMES_BRIDGE_POLICY      Read-only policy file, see policy.example.json.
  QAMRA_GATEWAY_TOKEN_FILE  File with the bearer token (32 characters or more).
  QAMRA_GATEWAY_HOST        Host header that Qamra sends. Default hermes-gateway.internal.
  QAMRA_GATEWAY_PORT        Loopback port. Default 8765.
"""

import hmac
import importlib
import json
import os
import sys
from pathlib import Path

import uvicorn
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations

# evaluate_alerts is left out on purpose: evaluating alerts can write.
TOOLS = ("list_bots", "get_bot_status", "list_bot_jobs", "list_incidents")
MAX_BODY_BYTES = 64 * 1024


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
    """Refuse to start unless the bridge itself is limited to reads."""
    policy = json.loads(Path(required("HERMES_BRIDGE_POLICY")).read_text(encoding="utf-8"))
    if policy.get("allowed_tiers") != ["read"] or not policy.get("allowed_bots"):
        sys.exit('The policy must name allowed_bots and set allowed_tiers to ["read"]')
    if set(policy) - {"allowed_bots", "allowed_tiers"}:
        sys.exit("The policy may only contain allowed_bots and allowed_tiers")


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


def build_app(host: str, port: int):
    sys.path.insert(0, required("HERMES_BRIDGE_DIR"))
    bridge = importlib.import_module("bridge")
    server = MCPServer("Qamra Hermes gateway")
    read_only = ToolAnnotations(read_only_hint=True)
    for name in TOOLS:
        # These are the bridge's governed functions, so its policy still applies.
        server.tool(name=name, annotations=read_only, structured_output=False)(getattr(bridge, name))
    return server.streamable_http_app(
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
        limit_concurrency=8,
    )


if __name__ == "__main__":
    main()
