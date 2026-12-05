from pitwall.corpus import load_tables
from pitwall.live.consumer import project_batch
from pitwall.live.state import timing_rows
from pitwall.pipeline import seed_tables


def test_timing_state_survives_a_position_only_follow_up_batch() -> None:
    state: dict = {}
    project_batch(
        [
            {
                "topic": "v1/intervals",
                "session_key": 11430,
                "driver_number": 43,
                "generation": 0,
                "gap_to_leader": "+1.204",
                "interval": "+0.400",
                "date": "2026-12-04T10:00:00Z",
                "message_id": "gap",
            }
        ],
        state=state,
    )
    project_batch(
        [
            {
                "topic": "v1/position",
                "session_key": 11430,
                "driver_number": 43,
                "generation": 0,
                "position": 8,
                "date": "2026-12-04T10:00:01Z",
                "message_id": "pos",
            }
        ],
        state=state,
    )
    row = timing_rows(state)[0]
    assert row["position"] == 8
    assert row["gap_to_leader"] == "+1.204"
    assert row["interval"] == "+0.400"


def test_a_car_data_row_does_not_clear_the_latest_position() -> None:
    positions: dict = {}
    first = project_batch(
        [
            {
                "topic": "v1/telemetry",
                "session_key": 11430,
                "driver_number": 43,
                "date": "2026-12-04T10:00:01Z",
                "x": 12.5,
                "y": -4.25,
                "z": 1.5,
            }
        ],
        positions=positions,
    )
    assert first["live_car_position"][0]["x"] == 12.5
    second = project_batch(
        [
            {
                "topic": "v1/telemetry",
                "session_key": 11430,
                "driver_number": 43,
                "date": "2026-12-04T10:00:02Z",
                "speed": 280,
                "x": None,
                "y": None,
                "z": None,
            }
        ],
        positions=positions,
    )
    assert second["live_car_position"] == []
    assert positions[(11430, 43)]["x"] == 12.5
    assert positions[(11430, 43)]["z"] == 1.5
    older = project_batch(
        [
            {
                "topic": "v1/telemetry",
                "session_key": 11430,
                "driver_number": 43,
                "date": "2026-12-04T10:00:00Z",
                "x": 1,
                "y": 1,
                "z": 0,
            }
        ],
        positions=positions,
    )
    assert older["live_car_position"] == []
    assert positions[(11430, 43)]["x"] == 12.5


def test_session_status_does_not_wipe_the_extrapolated_clock() -> None:
    clocks: dict = {}
    project_batch(
        [
            {
                "topic": "v1/clock",
                "session_key": 11430,
                "date": "2026-12-04T13:35:14Z",
                "clock_utc": "2026-12-04T13:35:14Z",
                "extrapolating": True,
                "remaining": "00:04:46",
                "session_status": None,
            }
        ],
        clocks=clocks,
    )
    project_batch(
        [
            {
                "topic": "v1/clock",
                "session_key": 11430,
                "date": "2026-12-04T14:00:00Z",
                "clock_utc": None,
                "extrapolating": None,
                "session_status": "Finished",
            }
        ],
        clocks=clocks,
    )
    assert clocks[11430]["clock_utc"] == "2026-12-04T13:35:14Z"
    assert clocks[11430]["extrapolating"] is True
    assert clocks[11430]["session_status"] == "Finished"


def test_seed_tables_load_the_telemetry_parquet() -> None:
    tables = seed_tables()
    rows = tables["car_telemetry"]
    assert rows
    assert rows[0]["session_key"] == 9165
    assert rows[0]["driver_number"] == 1
    assert rows[0]["speed"] == 280
    assert rows[0]["distance"] == 0
    assert "car_telemetry" not in load_tables()
