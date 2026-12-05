import json

import httpx

from pitwall.corpus import read_json
from pitwall.live.race_control import track_status
from pitwall.live.signalr import (
    FREE_TOPICS,
    SUBSCRIPTION_TOPICS,
    LiveTimingMirror,
    decode_deflated,
    deep_merge,
    handshake_frame,
    iter_frames,
    subscribe_frame,
    topics_for,
)
from pitwall.live.signalr_client import negotiate
from pitwall.paths import find_repo_root


def _frames() -> dict:
    path = find_repo_root() / "fixtures" / "signalr" / "frames.json"
    return json.loads(path.read_text(encoding="utf-8"))


def test_singapore_race_control_capture_finishes_under_the_chequered_flag() -> None:
    rows = read_json(find_repo_root() / "fixtures" / "raw" / "openf1" / "race_control_9165.json")
    status = track_status(rows)
    assert status["trackStatus"] == "CHEQUERED"
    assert status["trackMessage"] == "CHEQUERED FLAG"
    assert status["safetyCarDeployments"] == 2


def test_recorded_frames_merge_timing_deltas_without_dropping_state() -> None:
    recorded = _frames()
    mirror = LiveTimingMirror()
    initial = mirror.apply(recorded["snapshot"])
    assert mirror.session_key == 9165
    assert mirror.meeting_key == 1219
    leader = next(row for row in initial if row["topic"] == "v1/position")
    assert leader["driver_number"] == 1
    assert leader["position"] == 1
    lap = next(row for row in initial if row["topic"] == "v1/laps")
    assert lap["lap_duration"] == 96.575
    assert lap["lap_number"] == 61
    safety = next(row for row in initial if row.get("message") == "SAFETY CAR DEPLOYED")
    assert safety["category"] == "SafetyCar"
    weather = next(row for row in initial if row["topic"] == "v1/weather")
    assert weather["air_temperature"] == 30.0
    assert weather["track_temperature"] == 38.3
    assert weather["rainfall"] == 0
    driver = next(row for row in initial if row["topic"] == "v1/drivers")
    assert driver["name_acronym"] == "VER"
    assert driver["team_colour"] == "3671C6"
    clear = next(row for row in initial if row.get("flag") == "GREEN")
    assert clear["message"] == "AllClear"

    delta = mirror.apply(recorded["timing_delta"])
    moved = next(row for row in delta if row["topic"] == "v1/position")
    gap = next(row for row in delta if row["topic"] == "v1/intervals")
    assert moved["position"] == 2
    assert gap["gap_to_leader"] == "+1.204"
    assert gap["interval"] == "+0.842"
    preserved = mirror.state["TimingData"]["Lines"]["1"]["LastLapTime"]["Value"]
    assert preserved == "1:36.575"
    assert "_kf" not in mirror.state["TimingData"]["Lines"]["1"]["IntervalToPositionAhead"]

    yellow = mirror.apply(recorded["track_delta"])
    assert yellow[0]["flag"] == "YELLOW"
    assert yellow[0]["message"] == "Yellow"


def test_recorded_z_frames_decode_car_data_and_position() -> None:
    recorded = _frames()
    car = decode_deflated(recorded["car_data_z"])
    assert car["Entries"][0]["Cars"]["1"]["Channels"]["2"] == 287
    assert car["Entries"][0]["Cars"]["1"]["Channels"]["0"] == 11200
    position = decode_deflated(json.dumps(recorded["position_z"]))
    assert position["Position"][0]["Entries"]["1"]["X"] == 12345
    assert position["Position"][0]["Entries"]["1"]["Y"] == 67890

    mirror = LiveTimingMirror()
    mirror.apply(recorded["snapshot"])
    samples = mirror.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": ["CarData.z", recorded["car_data_z"], "2023-09-17T13:10:01.100Z"],
        }
    )
    sample = samples[0]
    assert sample["topic"] == "v1/telemetry"
    assert sample["driver_number"] == 1
    assert sample["speed"] == 287
    assert sample["rpm"] == 11200
    assert sample["n_gear"] == 8
    assert sample["throttle"] == 96
    assert sample["brake"] == 0
    assert sample["drs"] == 0

    gps = mirror.apply(
        {"type": 1, "target": "feed", "arguments": ["Position.z", recorded["position_z"], ""]}
    )
    assert gps[0]["x"] == 12345
    assert gps[0]["y"] == 67890


def test_position_z_keeps_xyz_and_skips_a_car_with_no_coordinates() -> None:
    mirror = LiveTimingMirror()
    mirror.session_key = 11430
    mirror.meeting_key = 1266
    rows = mirror.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": [
                "Position.z",
                {
                    "Position": [
                        {
                            "Timestamp": "2026-12-04T10:00:00.100Z",
                            "Entries": {
                                "43": {"X": 12.5, "Y": -4.25, "Z": 1.5},
                                "1": {"Status": "OffTrack"},
                            },
                        }
                    ]
                },
                "",
            ],
        }
    )
    assert len(rows) == 1
    assert rows[0]["driver_number"] == 43
    assert rows[0]["x"] == 12.5
    assert rows[0]["y"] == -4.25
    assert rows[0]["z"] == 1.5
    assert rows[0]["topic"] == "v1/telemetry"


def test_deep_merge_ignores_kf_and_keeps_unrelated_fields() -> None:
    merged = deep_merge(
        {"Lines": {"1": {"Position": "1", "LastLapTime": {"Value": "1:36.575"}}}},
        {"Lines": {"1": {"Position": "3", "_kf": True}, "_kf": True}},
    )
    assert merged["Lines"]["1"]["Position"] == "3"
    assert merged["Lines"]["1"]["LastLapTime"]["Value"] == "1:36.575"
    assert "_kf" not in merged
    assert "_kf" not in merged["Lines"]["1"]


def test_timing_state_keeps_the_gap_when_a_newer_position_arrives() -> None:
    from pitwall.live.state import apply_timing_message, empty_timing_state, timing_rows

    state = empty_timing_state()
    apply_timing_message(
        state,
        {
            "topic": "v1/intervals",
            "session_key": 9165,
            "driver_number": 1,
            "generation": 1,
            "gap_to_leader": "+1.204",
            "interval": "+0.842",
            "date": "2023-09-17T13:10:01Z",
        },
    )
    apply_timing_message(
        state,
        {
            "topic": "v1/position",
            "session_key": 9165,
            "driver_number": 1,
            "generation": 1,
            "position": 2,
            "date": "2023-09-17T13:10:02Z",
        },
    )
    apply_timing_message(
        state,
        {
            "topic": "v1/intervals",
            "session_key": 9165,
            "driver_number": 1,
            "generation": 1,
            "gap_to_leader": "+9.999",
            "interval": "+9.999",
            "date": "2023-09-17T13:09:00Z",
        },
    )
    row = timing_rows(state)[0]
    assert row["position"] == 2
    assert row["gap_to_leader"] == "+1.204"
    assert row["interval"] == "+0.842"


def test_protocol_frames_and_topic_gating() -> None:
    assert handshake_frame().endswith("\x1e")
    assert json.loads(handshake_frame()[:-1]) == {"protocol": "json", "version": 1}
    free = topics_for(subscription=False)
    paid = topics_for(subscription=True)
    assert list(FREE_TOPICS) == free
    assert "CarData.z" not in free
    assert "Position.z" not in free
    assert paid[-2:] == list(SUBSCRIPTION_TOPICS)
    subscribed = json.loads(subscribe_frame(free)[:-1])
    assert subscribed["target"] == "Subscribe"
    assert subscribed["arguments"] == [free]
    frames, rest = iter_frames(handshake_frame() + subscribe_frame(["TimingData"]))
    assert rest == ""
    assert frames[0]["protocol"] == "json"
    assert frames[1]["target"] == "Subscribe"


def test_driver_list_delta_keeps_the_name_and_a_list_before_session_info_is_flushed() -> None:
    recorded = _frames()
    mirror = LiveTimingMirror()
    mirror.apply(recorded["snapshot"])
    delta = mirror.apply(
        {"type": 1, "target": "feed", "arguments": ["DriverList", {"1": {"Line": 3}}, ""]}
    )
    driver = next(row for row in delta if row["topic"] == "v1/drivers" and row["driver_number"] == 1)
    assert driver["name_acronym"] == "VER"
    assert driver["full_name"] == "Max VERSTAPPEN"
    assert driver["team_colour"] == "3671C6"

    early = LiveTimingMirror()
    dropped = early.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": [
                "DriverList",
                {
                    "43": {
                        "RacingNumber": "43",
                        "FullName": "Franco COLAPINTO",
                        "Tla": "COL",
                        "TeamName": "Alpine",
                        "TeamColour": "FF87BC",
                        "BroadcastName": "F COLAPINTO",
                    }
                },
                "",
            ],
        }
    )
    assert dropped == []
    assert early.session_key == 0
    flushed = early.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": [
                "SessionInfo",
                {
                    "Key": 11430,
                    "Name": "Practice 2",
                    "Type": "Practice",
                    "StartDate": "2026-12-04T10:00:00Z",
                    "Meeting": {
                        "Key": 1266,
                        "Location": "Yas Island",
                        "Country": {"Name": "Abu Dhabi", "Code": "ARE"},
                        "Circuit": {"ShortName": "Yas Marina"},
                    },
                },
                "2026-12-04T10:00:01Z",
            ],
        }
    )
    named = next(row for row in flushed if row["topic"] == "v1/drivers")
    assert named["session_key"] == 11430
    assert named["driver_number"] == 43
    assert named["name_acronym"] == "COL"
    assert named["full_name"] == "Franco COLAPINTO"


def test_extrapolated_clock_merges_and_session_status_finishes_the_session() -> None:
    mirror = LiveTimingMirror()
    mirror.session_key = 11430
    mirror.meeting_key = 1266
    started = mirror.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": [
                "ExtrapolatedClock",
                {"Utc": "2026-12-04T13:35:14.250Z", "Remaining": "00:04:46", "Extrapolating": True},
                "2026-12-04T13:35:14.250Z",
            ],
        }
    )
    assert started[0]["topic"] == "v1/clock"
    assert started[0]["clock_utc"] == "2026-12-04T13:35:14.250Z"
    assert started[0]["extrapolating"] is True
    nudged = mirror.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": ["ExtrapolatedClock", {"Utc": "2026-12-04T13:35:15.250Z"}, "2026-12-04T13:35:15.250Z"],
        }
    )
    assert nudged[0]["clock_utc"] == "2026-12-04T13:35:15.250Z"
    assert nudged[0]["extrapolating"] is True
    finished = mirror.apply(
        {
            "type": 1,
            "target": "feed",
            "arguments": ["SessionStatus", {"Status": "Finished"}, "2026-12-04T14:00:00Z"],
        }
    )
    assert finished[0]["session_status"] == "Finished"


def test_negotiate_continues_when_options_returns_405_and_reads_the_post_cookie() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "OPTIONS":
            return httpx.Response(405)
        assert "cookie" not in {key.lower() for key in request.headers}
        return httpx.Response(
            200,
            json={"connectionToken": "conn-405"},
            headers={"set-cookie": "AWSALBCORS=from-post; Path=/"},
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        connection, cookie = negotiate(client, "https://livetiming.formula1.com/signalrcore", None)
    assert connection == "conn-405"
    assert cookie == "from-post"


def test_negotiate_sends_the_sticky_cookie_and_optional_bearer_token() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.method == "OPTIONS":
            return httpx.Response(200, headers={"set-cookie": "AWSALBCORS=sticky-node; Path=/"})
        assert request.headers["cookie"] == "AWSALBCORS=sticky-node"
        return httpx.Response(
            200,
            json={"connectionToken": "conn-1", "negotiateVersion": 1},
            headers={"set-cookie": "AWSALBCORS=sticky-node; Path=/"},
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        connection, cookie = negotiate(client, "https://livetiming.formula1.com/signalrcore", None)
    assert connection == "conn-1"
    assert cookie == "sticky-node"
    assert seen[1].headers.get("authorization") is None

    def authed(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            assert request.headers["authorization"] == "Bearer subscription-token"
        return handler(request)

    with httpx.Client(transport=httpx.MockTransport(authed)) as client:
        negotiate(client, "https://livetiming.formula1.com/signalrcore", "subscription-token")
