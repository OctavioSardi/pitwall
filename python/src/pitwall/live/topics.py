"""One Redpanda topic per OpenF1 live stream."""

from __future__ import annotations

STREAMS = (
    "position",
    "intervals",
    "laps",
    "stints",
    "pit",
    "race_control",
    "weather",
    "feed",
    "drivers",
    "session",
    "telemetry",
    "clock",
)


def kafka_topic(stream: str) -> str:
    name = stream.removeprefix("v1/")
    return f"openf1.{name}"


def kafka_topics() -> list[str]:
    return [kafka_topic(stream) for stream in STREAMS]


def stream_of(message_topic: str) -> str:
    return message_topic.removeprefix("v1/")
