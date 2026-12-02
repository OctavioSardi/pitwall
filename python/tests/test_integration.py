import os
import uuid

import pytest

from pitwall.config import get_settings
from pitwall.db import clickhouse as ch
from pitwall.live.bus import KafkaBus
from pitwall.live.messages import read_replay
from pitwall.paths import replay_path
from pitwall.pipeline import live_rows, quality_errors, seed

pytestmark = pytest.mark.integration


def test_seed_is_idempotent_and_quality_checks_pass() -> None:
    settings = get_settings()
    first = seed(settings)
    second = seed(settings)
    assert first > 0
    assert second == first
    client = ch.connect(settings)
    assert ch.count_final(client, "driver_standings") == 24
    assert ch.count_final(client, "race_results") == 43
    assert quality_errors(settings) == []


def test_redpanda_round_trip_of_a_replay_slice() -> None:
    if not os.environ.get("REDPANDA_BROKERS") and not os.environ.get("PITWALL_RUN_KAFKA"):
        settings = get_settings()
        brokers = settings.redpanda_brokers
    else:
        brokers = os.environ.get("REDPANDA_BROKERS", get_settings().redpanda_brokers)
    topic = f"pitwall.test.{uuid.uuid4().hex[:8]}"
    messages = read_replay(replay_path())[:12]
    bus = KafkaBus(brokers)
    published = bus.publish(topic, messages)
    consumed = bus.consume(topic, expected=published, timeout=30)
    assert len(consumed) == published
    assert {row["message_id"] for row in consumed} == {row["message_id"] for row in messages}
    settings = get_settings()
    client = ch.connect(settings)
    written = ch.insert_rows(client, "live_messages", live_rows(consumed))
    assert written == len({row["message_id"] for row in consumed})
