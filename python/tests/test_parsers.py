import json

import httpx
import pyarrow.parquet as pq

from pitwall.corpus import load_tables
from pitwall.ingest.jolpica import JolpicaClient, parse_results, parse_seasons
from pitwall.ingest.telemetry import (
    downsample_telemetry,
    extract_with_fastf1,
    load_telemetry_parquet,
    reference_api_telemetry,
    reference_trace,
)
from pitwall.live.messages import messages_from_rows, normalize_live_payload, read_replay
from pitwall.live.mqtt import LIVE_TOPICS, MissingTokenError, OpenF1MqttFeed
from pitwall.paths import find_repo_root, golden_dir, replay_path
from pitwall.rate_limit import RateLimiter
from pitwall.util import canonicalize, dedupe_rows


def test_jolpica_pagination_follows_offset() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        offset = int(request.url.params.get("offset", "0"))
        seasons = [{"season": "1950", "url": "a"}] if offset == 0 else [{"season": "1951", "url": "b"}]
        body = {
            "MRData": {
                "limit": "1",
                "offset": str(offset),
                "total": "2",
                "SeasonTable": {"Seasons": seasons},
            }
        }
        return httpx.Response(200, json=body)

    limiter = RateLimiter(per_second=1000, per_minute=1000, sleeper=lambda _seconds: None)
    with JolpicaClient("https://example.test/ergast/f1", limiter, transport=httpx.MockTransport(handler)) as client:
        seasons = client.seasons()
    assert [row["season"] for row in seasons] == [1950, 1951]


def test_openf1_client_sends_bearer_token_only_when_configured() -> None:
    seen: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["authorization"] = request.headers.get("authorization", "")
        return httpx.Response(200, json=[{"session_key": 1, "meeting_key": 2, "year": 2024,
                                          "date_start": "2024-01-01T00:00:00Z", "session_name": "Race",
                                          "session_type": "Race"}])

    from pitwall.ingest.openf1 import OpenF1Client

    limiter = RateLimiter(per_second=1000, per_minute=1000, sleeper=lambda _seconds: None)
    with OpenF1Client(
        "https://example.test/v1", limiter, token="secret-token", transport=httpx.MockTransport(handler)
    ) as client:
        rows = client.get("sessions", {"session_key": 1})
    assert rows[0]["session_key"] == 1
    assert seen["authorization"] == "Bearer secret-token"


def test_results_parser_keeps_a_driver_without_a_race_time() -> None:
    payload = {
        "MRData": {
            "RaceTable": {
                "Races": [
                    {
                        "season": "1950",
                        "round": "1",
                        "Results": [
                            {
                                "position": "21",
                                "positionText": "R",
                                "points": "0",
                                "number": "12",
                                "grid": "10",
                                "laps": "5",
                                "status": "Engine",
                                "Driver": {
                                    "driverId": "example",
                                    "givenName": "A",
                                    "familyName": "Driver",
                                },
                                "Constructor": {"constructorId": "alfa", "name": "Alfa Romeo"},
                            }
                        ],
                    }
                ]
            }
        }
    }
    row = parse_results(payload)[0]
    assert row["time_millis"] is None
    assert row["status"] == "Engine"
    assert row["driver_id"] == "example"


def test_dedupe_keeps_the_last_copy() -> None:
    rows = dedupe_rows(
        [
            {"season": 2024, "round": 1, "name": "first"},
            {"season": 2024, "round": 1, "name": "second"},
            {"season": 2024, "round": 2, "name": "other"},
        ],
        ("season", "round"),
    )
    assert [row["name"] for row in rows] == ["second", "other"]


def test_fixture_tables_match_known_results_and_golden_parquet() -> None:
    tables = load_tables()
    champion = next(row for row in tables["driver_standings"] if row["position"] == 1)
    assert champion["driver_id"] == "max_verstappen"
    assert champion["points"] == 437
    assert champion["wins"] == 9
    british = next(
        row for row in tables["race_results"] if row["season"] == 1950 and row["position"] == 1
    )
    assert british["driver_id"] == "farina"
    abu = next(row for row in tables["race_results"] if row["season"] == 2024 and row["position"] == 1)
    assert abu["driver_id"] == "norris"
    assert len(tables["seasons"]) == 77
    assert tables["seasons"][0]["season"] == 1950
    assert tables["seasons"][-1]["season"] == 2026
    assert tables["openf1_sessions"][0]["session_key"] == 9165
    assert len(tables["openf1_positions"]) == 405

    root = golden_dir()
    for name, rows in tables.items():
        golden = pq.read_table(root / f"{name}.parquet").to_pylist()
        assert canonicalize(rows) == canonicalize(golden), name


def test_replay_file_matches_the_position_and_interval_tables() -> None:
    tables = load_tables()
    built = messages_from_rows(tables["openf1_positions"], tables["openf1_intervals"])
    stored = read_replay(replay_path())
    assert stored == built
    assert stored[0]["message_id"]
    assert {message["topic"] for message in stored} == {"v1/position", "v1/intervals"}


def test_live_payload_message_id_is_stable() -> None:
    payload = {
        "session_key": 9165,
        "meeting_key": 1219,
        "driver_number": 55,
        "position": 1,
        "date": "2023-09-17T11:01:04.137000Z",
    }
    first = normalize_live_payload("v1/position", payload)
    second = normalize_live_payload("position", payload)
    assert first is not None and second is not None
    assert first["message_id"] == second["message_id"]
    assert first["topic"] == "v1/position"


def test_mqtt_requires_a_token_and_advertises_topics() -> None:
    feed = OpenF1MqttFeed("mqtt.openf1.org", 8883, token=None)
    try:
        feed.require_token()
    except MissingTokenError as exc:
        assert "OPENF1_TOKEN" in str(exc)
    else:
        raise AssertionError("expected MissingTokenError")
    assert "v1/position" in LIVE_TOPICS


def test_telemetry_schema_sample_and_downsampled_golden() -> None:
    rows = load_telemetry_parquet(golden_dir() / "telemetry_schema_sample.parquet")
    assert rows[0]["session_key"] == 0
    assert "distance" in rows[0]
    golden = load_telemetry_parquet(golden_dir() / "telemetry_downsampled.parquet")
    assert golden == downsample_telemetry(reference_trace(), every=2)
    assert golden[0]["driver_number"] == 1
    assert golden[0]["speed"] == 280
    assert golden[0]["distance"] == 0
    car1 = [row for row in reference_trace() if row["driver_number"] == 1]
    assert len(car1) >= 40
    assert min(row["speed"] for row in car1) < 120
    assert max(row["speed"] for row in car1) > 300
    live = json.loads((find_repo_root() / "fixtures/serving/live_context.json").read_text())
    assert live["9165"]["telemetry"] == reference_api_telemetry()


def test_extract_with_fastf1_uses_cache_and_downsamples(monkeypatch, tmp_path) -> None:
    captured: dict[str, object] = {}

    class FakeTelemetry:
        def __init__(self, driver: str) -> None:
            self.driver = driver

        def to_dict(self, orient: str = "records") -> list[dict[str, object]]:
            return [
                {
                    "Date": f"2023-09-17T12:10:0{index}Z",
                    "Distance": index * 10,
                    "Speed": 300 + index,
                    "Throttle": 80,
                    "Brake": index == 2,
                    "nGear": 7,
                    "RPM": 11000,
                    "DRS": 0,
                    "X": 1,
                    "Y": 2,
                }
                for index in range(3)
            ]

    class FakeLaps:
        def pick_drivers(self, driver: str):
            self.driver = driver
            return self

        def get_telemetry(self) -> FakeTelemetry:
            return FakeTelemetry(self.driver)

    class FakeSession:
        drivers = ["1"]
        laps = FakeLaps()

        def load(self, **kwargs: object) -> None:
            captured["load"] = kwargs

    class FakeCache:
        @staticmethod
        def enable_cache(path: str) -> None:
            captured["cache"] = path

    class FakeFastF1:
        Cache = FakeCache

        @staticmethod
        def get_session(year: int, event: str, session_name: str) -> FakeSession:
            captured["session"] = (year, event, session_name)
            return FakeSession()

    monkeypatch.setitem(__import__("sys").modules, "fastf1", FakeFastF1())
    rows = extract_with_fastf1(2023, "Singapore", "R", cache_dir=tmp_path, session_key=9165, every=2)
    assert captured["cache"] == str(tmp_path)
    assert captured["load"] == {"telemetry": True, "weather": False, "messages": False}
    assert rows[0]["speed"] == 300
    assert rows[0]["brake"] == 0
    assert rows[-1]["brake"] == 1
    assert len(rows) == 2


def test_memory_bus_replay_is_idempotent_by_message_id() -> None:
    from pitwall.live.bus import MemoryBus
    from pitwall.util import dedupe_rows

    messages = read_replay(replay_path())[:5]
    bus = MemoryBus()
    bus.publish("openf1.live", messages)
    bus.publish("openf1.live", messages)
    consumed = bus.consume("openf1.live")
    assert len(consumed) == 10
    assert len(dedupe_rows(consumed, ("message_id",))) == 5


def test_seasons_parser_reads_the_capture_header() -> None:
    raw = json.loads((find_repo_root() / "fixtures/raw/jolpica/seasons.json").read_text())
    assert parse_seasons(raw)[0]["season"] == 1950
