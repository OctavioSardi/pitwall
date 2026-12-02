"""Long-running live producers: replay, polite REST polling, and MQTT."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx

from pitwall.config import Settings
from pitwall.corpus import read_json
from pitwall.ingest.openf1 import OpenF1Client
from pitwall.live.bus import KafkaBus, MemoryBus
from pitwall.live.messages import normalize_live_payload, read_replay
from pitwall.live.mqtt import OpenF1MqttFeed
from pitwall.live.topics import kafka_topic
from pitwall.paths import find_repo_root, replay_path
from pitwall.rate_limit import RateLimiter
from pitwall.util import parse_datetime

POLL_ENDPOINTS = (
    ("position", "v1/position"),
    ("intervals", "v1/intervals"),
    ("laps", "v1/laps"),
    ("stints", "v1/stints"),
    ("pit", "v1/pit"),
    ("race_control", "v1/race_control"),
    ("weather", "v1/weather"),
)


def replay_messages(root: Path | None = None) -> list[dict[str, Any]]:
    """Recorded positions and intervals, plus the Singapore race-control and weather captures."""
    root = root or find_repo_root()
    messages = list(read_replay(replay_path(root)))
    raw = root / "fixtures" / "raw" / "openf1"
    control_path = raw / "race_control_9165.json"
    weather_path = raw / "weather_9165.json"
    if control_path.is_file():
        for row in read_json(control_path):
            normalized = normalize_live_payload("v1/race_control", row)
            if normalized:
                messages.append(normalized)
    if weather_path.is_file():
        for row in read_json(weather_path):
            normalized = normalize_live_payload("v1/weather", row)
            if normalized:
                messages.append(normalized)
    messages.sort(key=lambda item: (parse_datetime(item.get("date")) or _epoch(), item.get("topic") or "", item.get("driver_number") or 0))
    return messages


def stamp_generation(
    messages: list[dict[str, Any]], *, mode: str, generation: int
) -> list[dict[str, Any]]:
    stamped = []
    for message in messages:
        copy = dict(message)
        copy["mode"] = mode
        copy["generation"] = generation
        stamped.append(copy)
    return stamped


def iter_paced(
    messages: list[dict[str, Any]],
    *,
    speed: float,
    pace_seconds: float = 0,
    sleeper: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> Iterator[dict[str, Any]]:
    """Yield messages on a wall clock.

    `speed` 1 follows the recorded timestamps. 10 and 60 play that many times
    faster. 0 publishes as fast as the bus accepts. `pace_seconds` waits a
    fixed gap between messages and overrides speed, matching the phase 1 flag.
    """
    if not messages:
        return
    origin = parse_datetime(messages[0].get("date"))
    started = clock()
    for index, message in enumerate(messages):
        if index and pace_seconds > 0:
            sleeper(pace_seconds)
        elif index and speed > 0 and origin is not None:
            stamp = parse_datetime(message.get("date"))
            if stamp is not None:
                target = (stamp - origin).total_seconds() / speed
                delay = target - (clock() - started)
                if delay > 0:
                    sleeper(delay)
        yield message


def publish_messages(bus: KafkaBus | MemoryBus, messages: list[dict[str, Any]]) -> int:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for message in messages:
        topic = kafka_topic(str(message.get("topic") or "v1/position"))
        grouped.setdefault(topic, []).append(message)
    written = 0
    for topic, batch in grouped.items():
        written += bus.publish(topic, batch)
    return written


def produce_replay(
    settings: Settings,
    *,
    speed: float = 0,
    pace_seconds: float = 0,
    generation: int | None = None,
    bus: KafkaBus | MemoryBus | None = None,
    sleeper: Callable[[float], None] = time.sleep,
) -> int:
    messages = replay_messages()
    if not messages:
        return 0
    generation = int(time.time()) if generation is None else generation
    stamped = stamp_generation(messages, mode="replay", generation=generation)
    feed = _feed_message(stamped[0], mode="replay", generation=generation)
    target = bus or KafkaBus(settings.redpanda_brokers)
    count = publish_messages(target, [feed])
    if speed <= 0 and pace_seconds <= 0:
        return count + publish_messages(target, stamped)
    batch: list[dict[str, Any]] = []
    for message in iter_paced(stamped, speed=speed, pace_seconds=pace_seconds, sleeper=sleeper):
        batch.append(message)
        if len(batch) >= 100:
            count += publish_messages(target, batch)
            batch = []
    if batch:
        count += publish_messages(target, batch)
    return count


def produce_poll(
    settings: Settings,
    *,
    session_key: str | int = "latest",
    interval_seconds: float = 20,
    once: bool = False,
    bus: KafkaBus | MemoryBus | None = None,
    sleeper: Callable[[float], None] = time.sleep,
) -> int:
    """Poll OpenF1 REST during an ongoing session.

    `session_key=latest` follows the current meeting. The client waits inside
    the shared rate limiter. Cursors and message ids keep a cycle from
    republishing samples the bus already accepted.
    """
    limiter = RateLimiter(settings.openf1_max_per_second, settings.openf1_max_per_minute)
    target = bus or KafkaBus(settings.redpanda_brokers)
    generation = int(time.time())
    seen: set[str] = set()
    cursors: dict[str, str] = {}
    written = 0
    with OpenF1Client(settings.openf1_base_url, limiter, token=settings.openf1_token) as client:
        resolved = resolve_live_session(client, session_key)
        if resolved is None:
            raise RuntimeError("OpenF1 did not return a live or latest session")
        feed = _feed_message(resolved, mode="poll", generation=generation)
        written += publish_messages(target, [feed])
        while True:
            fresh = poll_once(client, int(resolved["session_key"]), cursors, seen)
            stamped = stamp_generation(fresh, mode="poll", generation=generation)
            if stamped:
                written += publish_messages(target, stamped)
            if once:
                return written
            sleeper(interval_seconds)


def produce_signalr(settings: Settings, *, bus: KafkaBus | MemoryBus | None = None) -> None:
    """Primary live producer. Publishes the F1 SignalR hub onto the Redpanda topics.

    Free topics (timing, race control, weather, drivers) need no token.
    `F1TV_SUBSCRIPTION_TOKEN` adds `CarData.z` and `Position.z`.
    """
    from pitwall.live.signalr_client import stream_signalr

    target = bus or KafkaBus(settings.redpanda_brokers)
    generation = int(time.time())
    started = False

    def handler(events: list[dict[str, Any]]) -> None:
        nonlocal started
        stamped = stamp_generation(events, mode="signalr", generation=generation)
        if not stamped:
            return
        if not started:
            publish_messages(target, [_feed_message(stamped[0], mode="signalr", generation=generation)])
            started = True
        publish_messages(target, stamped)

    stream_signalr(settings, handler)


def produce_mqtt(settings: Settings, *, limit: int | None = None, bus: KafkaBus | MemoryBus | None = None) -> int:
    feed = OpenF1MqttFeed(
        settings.openf1_mqtt_host,
        settings.openf1_mqtt_port,
        settings.openf1_token,
    )
    feed.require_token()
    target = bus or KafkaBus(settings.redpanda_brokers)
    generation = int(time.time())
    written = 0
    announced = False
    for message in feed.iter_messages(limit=limit):
        stamped = stamp_generation([message], mode="mqtt", generation=generation)[0]
        if not announced:
            written += publish_messages(
                target, [_feed_message(stamped, mode="mqtt", generation=generation)]
            )
            announced = True
        written += publish_messages(target, [stamped])
    return written


def resolve_live_session(client: OpenF1Client, session_key: str | int) -> dict[str, Any] | None:
    if session_key != "latest":
        rows = client.get("sessions", {"session_key": session_key})
        return _session_stub(rows[0]) if rows else None
    sessions = client.get("sessions", {"session_key": "latest"})
    if sessions:
        return _session_stub(sessions[0])
    meetings = client.get("meetings", {"meeting_key": "latest"})
    if not meetings:
        return None
    meeting_key = meetings[0]["meeting_key"]
    meeting_sessions = client.get("sessions", {"meeting_key": meeting_key})
    if not meeting_sessions:
        return None
    current = _ongoing(meeting_sessions) or max(meeting_sessions, key=lambda row: row.get("date_start") or "")
    return _session_stub(current)


def poll_once(
    client: OpenF1Client,
    session_key: int,
    cursors: dict[str, str],
    seen: set[str],
) -> list[dict[str, Any]]:
    fresh: list[dict[str, Any]] = []
    for endpoint, topic in POLL_ENDPOINTS:
        params: dict[str, Any] = {"session_key": session_key}
        cursor = cursors.get(endpoint)
        if cursor:
            params["date>"] = cursor
        try:
            rows = client.get(endpoint, params)
        except (httpx.HTTPError, ValueError):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            normalized = normalize_live_payload(topic, row)
            if normalized is None:
                continue
            identity = normalized["message_id"]
            if identity in seen:
                continue
            seen.add(identity)
            fresh.append(normalized)
            stamp = str(normalized.get("date") or "")
            if stamp and stamp > cursors.get(endpoint, ""):
                cursors[endpoint] = stamp
    return fresh


def _session_stub(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_key": int(row["session_key"]),
        "meeting_key": int(row.get("meeting_key") or 0),
        "date": row.get("date_start") or row.get("date") or "1970-01-01T00:00:00Z",
    }


def _ongoing(sessions: list[dict[str, Any]]) -> dict[str, Any] | None:
    now = datetime.now().astimezone()
    for row in sessions:
        start = parse_datetime(row.get("date_start"))
        end = parse_datetime(row.get("date_end"))
        if start and end and start <= now <= end:
            return row
    return None


def _feed_message(source: dict[str, Any], *, mode: str, generation: int) -> dict[str, Any]:
    payload = {
        "session_key": int(source["session_key"]),
        "meeting_key": int(source.get("meeting_key") or 0),
        "date": source.get("date") or "1970-01-01T00:00:00Z",
        "mode": mode,
        "generation": generation,
    }
    message = normalize_live_payload("v1/feed", payload)
    if message is None:
        raise RuntimeError("Could not build the live feed status message")
    message["mode"] = mode
    message["generation"] = generation
    return message


def _epoch() -> datetime:
    from datetime import UTC

    return datetime(1970, 1, 1, tzinfo=UTC)
