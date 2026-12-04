"""Kafka producer and consumer for the live path. A memory bus exists for tests."""

from __future__ import annotations

import json
import time
from collections.abc import Callable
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

    def _config(self, **extra: Any) -> dict[str, Any]:
        # librdkafka resolves `localhost` to ::1 first. An IPv4-only SSH tunnel
        # then fails before it ever tries 127.0.0.1. Force IPv4.
        return {"bootstrap.servers": self.brokers, "broker.address.family": "v4", **extra}

    def publish(self, topic: str, messages: list[dict[str, Any]]) -> int:
        from confluent_kafka import Producer

        producer = Producer(self._config(**{"client.id": "pitwall-replay"}))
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
            self._config(
                **{
                    "group.id": f"pitwall-live-{uuid4().hex[:8]}",
                    "auto.offset.reset": "earliest",
                    "enable.auto.commit": False,
                },
            )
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

    def consume_committed(
        self,
        topics: list[str],
        handler: Callable[[list[dict[str, Any]]], None],
        *,
        group_id: str,
        until_idle: float | None = None,
        batch_size: int = 200,
        flush_seconds: float = 0.25,
    ) -> int:
        """Read with a stable consumer group and commit only after `handler` returns.

        A restart continues from the committed offset. `auto.offset.reset` is
        `earliest` only when this group has never committed that partition.
        `until_idle` stops after that many seconds with no records, which is
        how the one-shot replay command finishes. The long-running consumer
        leaves it unset.
        """
        from confluent_kafka import Consumer, KafkaError

        consumer = Consumer(
            self._config(
                **{
                    "group.id": group_id,
                    "auto.offset.reset": "earliest",
                    "enable.auto.commit": False,
                    "session.timeout.ms": 10000,
                },
            )
        )
        consumer.subscribe(topics)
        handled = 0
        batch: list[dict[str, Any]] = []
        last_record = None
        idle_for = 0.0
        flush_at = time.monotonic() + flush_seconds
        try:
            while True:
                polled = consumer.poll(0.2)
                if polled is None:
                    idle_for += 0.2
                elif polled.error():
                    if polled.error().code() == KafkaError._PARTITION_EOF:
                        idle_for += 0.2
                    else:
                        raise RuntimeError(polled.error())
                else:
                    idle_for = 0.0
                    batch.append(json.loads(polled.value().decode()))
                    last_record = polled
                ready = batch and (len(batch) >= batch_size or time.monotonic() >= flush_at)
                if ready:
                    handler(batch)
                    consumer.commit(message=last_record, asynchronous=False)
                    handled += len(batch)
                    batch = []
                    last_record = None
                    flush_at = time.monotonic() + flush_seconds
                if until_idle is not None and idle_for >= until_idle:
                    if batch and last_record is not None:
                        handler(batch)
                        consumer.commit(message=last_record, asynchronous=False)
                        handled += len(batch)
                    break
        finally:
            consumer.close()
        return handled
