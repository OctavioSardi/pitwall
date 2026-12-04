import logging

from pitwall.db.clickhouse import insert_rows


class _Client:
    def __init__(self) -> None:
        self.inserted: tuple[str, list[list[object]], list[str]] | None = None

    def insert(self, table: str, data: list[list[object]], column_names: list[str]) -> None:
        self.inserted = (table, data, column_names)


def test_insert_rows_drops_a_live_feed_row_without_a_timestamp(caplog) -> None:
    client = _Client()
    rows = [
        {
            "session_key": 11430,
            "mode": "signalr",
            "generation": 1,
            "updated_at": "2026-12-04T10:00:00Z",
        },
        {
            "session_key": 11431,
            "mode": "signalr",
            "generation": 1,
            "updated_at": None,
        },
    ]
    with caplog.at_level(logging.WARNING):
        written = insert_rows(client, "live_feed", rows)
    assert written == 1
    assert client.inserted is not None
    assert client.inserted[0] == "live_feed"
    assert len(client.inserted[1]) == 1
    assert client.inserted[1][0][0] == 11430
    assert "dropped 1 live_feed row(s) missing a timestamp" in caplog.text


def test_insert_rows_keeps_the_earlier_row_when_a_later_copy_has_no_timestamp() -> None:
    client = _Client()
    rows = [
        {
            "session_key": 11430,
            "driver_number": 43,
            "date": "2026-12-04T10:00:00Z",
            "distance": None,
            "speed": 280,
            "throttle": 90,
            "brake": 0,
            "n_gear": 8,
            "rpm": 11000,
            "drs": 0,
            "x": None,
            "y": None,
        },
        {
            "session_key": 11430,
            "driver_number": 43,
            "date": None,
            "distance": None,
            "speed": 10,
            "throttle": 0,
            "brake": 0,
            "n_gear": 1,
            "rpm": 4000,
            "drs": 0,
            "x": None,
            "y": None,
        },
    ]
    written = insert_rows(client, "car_telemetry", rows)
    assert written == 1
    assert client.inserted is not None
    speed_index = client.inserted[2].index("speed")
    assert client.inserted[1][0][speed_index] == 280


def test_insert_rows_skips_the_insert_when_every_row_lacks_a_timestamp() -> None:
    client = _Client()
    written = insert_rows(
        client,
        "live_feed",
        [{"session_key": 1, "mode": "signalr", "generation": 0, "updated_at": ""}],
    )
    assert written == 0
    assert client.inserted is None
