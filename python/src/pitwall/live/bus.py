"""Kafka producer and consumer for the live path. A memory bus exists for tests."""

from __future__ import annotations

import json
import time
from typing import Any
from uuid import uuid4


class MemoryBus:
    def __init__(self) -> None:
        self.topics: dict[str, list[dict[str, Any]]] = {}

    def publish(self, topic: str, messages: list[dict[str, Any]]) -> int:
        self.topics.setdefault(topic, []).extend(messages)
        return len(messages)

    def consume(self, topic: str, expected: int | None = None, timeout: float = 5) -> list[dict[str, Any]]:
        rows = list(self.topics.get(topic, []))
        if expected is not None:
            return rows[:expected]
        return rows


class KafkaBus:
    def __init__(self, brokers: str) -> None:
        self.brokers = brokers

    def publish(self, topic: str, messages: list[dict[str, Any]]) -> int:
        from confluent_kafka import Producer

        producer = Producer({"bootstrap.servers": self.brokers, "client.id": "pitwall-replay"})
        for message in messages:
            producer.produce(
                topic,
                json.dumps(message, separators=(",", ":")).encode(),
                key=f"{message.get('session_key')}:{message.get('driver_number')}".encode(),
            )
        remaining = producer.flush(30)
        if remaining:
            raise TimeoutError(f"{remaining} Kafka messages were still buffered after flush")
        return len(messages)

    def consume(self, topic: str, expected: int | None = None, timeout: float = 30) -> list[dict[str, Any]]:
        from confluent_kafka import Consumer

        consumer = Consumer(
            {
                "bootstrap.servers": self.brokers,
                "group.id": f"pitwall-live-{uuid4().hex[:8]}",
                "auto.offset.reset": "earliest",
                "enable.auto.commit": False,
            }
        )
        consumer.subscribe([topic])
        collected: list[dict[str, Any]] = []
        deadline = time.monotonic() + timeout
        idle_deadline = time.monotonic() + min(3.0, timeout)
        try:
            while time.monotonic() < deadline:
                polled = consumer.poll(0.5)
                if polled is None:
                    if expected is not None and len(collected) >= expected:
                        break
                    if expected is None and collected and time.monotonic() > idle_deadline:
                        break
                    continue
                if polled.error():
                    raise RuntimeError(polled.error())
                collected.append(json.loads(polled.value().decode()))
                idle_deadline = time.monotonic() + 1.5
                if expected is not None and len(collected) >= expected:
                    break
        finally:
            consumer.close()
        return collected
