"""Minimal MCP stdio client used by the evaluation harness."""

from __future__ import annotations

import json
import os
import select
import subprocess
from pathlib import Path
from typing import Any


class McpSession:
    def __init__(self, process: subprocess.Popen[bytes]) -> None:
        self.process = process
        self._next_id = 1

    def request(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        request_id = self._next_id
        self._next_id += 1
        self._send({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})
        while True:
            message = self._read()
            if message.get("id") == request_id:
                if "error" in message:
                    raise RuntimeError(json.dumps(message["error"]))
                return message["result"]

    def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def close(self) -> None:
        if self.process.stdin:
            self.process.stdin.close()
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()

    def _send(self, payload: dict[str, Any]) -> None:
        if self.process.stdin is None:
            raise RuntimeError("MCP process has no stdin")
        # The TypeScript SDK speaks newline-delimited JSON-RPC on stdio.
        self.process.stdin.write(json.dumps(payload).encode() + b"\n")
        self.process.stdin.flush()

    def _read(self, timeout: float = 20) -> dict[str, Any]:
        if self.process.stdout is None:
            raise RuntimeError("MCP process has no stdout")
        ready, _, _ = select.select([self.process.stdout], [], [], timeout)
        if not ready:
            raise TimeoutError("Timed out waiting for the MCP server. See /tmp/pitwall-mcp-stderr.log")
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("MCP server closed stdout. See /tmp/pitwall-mcp-stderr.log")
        return json.loads(line.decode())


def _stderr(name: str):
    path = Path("/tmp") / name
    return path.open("wb")


def start_api(repo: Path, port: int) -> subprocess.Popen[bytes]:
    env = os.environ.copy()
    env.update(
        {
            "PITWALL_DATA_SOURCE": "fixture",
            "PITWALL_REPO_ROOT": str(repo),
            "API_HOST": "127.0.0.1",
            "API_PORT": str(port),
        }
    )
    return subprocess.Popen(
        ["node", str(repo / "apps" / "api" / "dist" / "index.js")],
        cwd=repo,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=_stderr("pitwall-api-stderr.log"),
    )


def start_mcp(repo: Path, api_url: str) -> McpSession:
    env = os.environ.copy()
    env["PITWALL_API_URL"] = api_url
    process = subprocess.Popen(
        ["node", str(repo / "apps" / "mcp" / "dist" / "index.js")],
        cwd=repo,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=_stderr("pitwall-mcp-stderr.log"),
    )
    session = McpSession(process)
    session.request(
        "initialize",
        {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "pitwall-eval", "version": "0.1.0"},
        },
    )
    session.notify("notifications/initialized")
    return session
