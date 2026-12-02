"""Optional OpenF1 MQTT client.

Historical REST does not need a token. The live broker does. Replay mode is
the supported path until OPENF1_TOKEN is configured. This module normalizes
MQTT payloads into the same messages the replay fixture produces.
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from typing import Any

from pitwall.live.messages import normalize_live_payload

LIVE_TOPICS = (
    "v1/position",
    "v1/intervals",
    "v1/laps",
    "v1/pit",
    "v1/stints",
    "v1/race_control",
    "v1/weather",
)


class MissingTokenError(RuntimeError):
    """Raised when a live MQTT connection is requested without OPENF1_TOKEN."""


class OpenF1MqttFeed:
    def __init__(self, host: str, port: int, token: str | None, username: str = "pitwall") -> None:
        self.host = host
        self.port = port
        self.token = token
        self.username = username

    def require_token(self) -> str:
        if not self.token:
            raise MissingTokenError(
                "OpenF1 live MQTT needs OPENF1_TOKEN. "
                "Use `pitwall live replay` to play the recorded session without a token."
            )
        return self.token

    def iter_messages(self, limit: int | None = None) -> Iterator[dict[str, Any]]:
        import paho.mqtt.client as mqtt

        token = self.require_token()
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="pitwall-live")
        client.username_pw_set(self.username, token)
        client.tls_set()
        queue: list[dict[str, Any]] = []

        def on_message(_client: Any, _userdata: Any, message: Any) -> None:
            payload = json_loads(message.payload)
            if payload is None:
                return
            normalized = normalize_live_payload(message.topic, payload)
            if normalized:
                queue.append(normalized)

        client.on_message = on_message
        client.connect(self.host, self.port)
        for topic in LIVE_TOPICS:
            client.subscribe(topic)
        client.loop_start()
        produced = 0
        try:
            while limit is None or produced < limit:
                if not queue:
                    time.sleep(0.05)
                    continue
                yield queue.pop(0)
                produced += 1
        finally:
            client.loop_stop()
            client.disconnect()


def json_loads(payload: bytes) -> dict[str, Any] | None:
    import json

    try:
        parsed = json.loads(payload.decode())
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(parsed, dict):
        return None
    return parsed
