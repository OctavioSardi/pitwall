"""F1 live timing over ASP.NET Core SignalR.

The public hub is `Streaming` at
`https://livetiming.formula1.com/signalrcore/negotiate?negotiateVersion=1`.
Messages are JSON objects terminated by the record separator `\\x1e`.
The negotiate response sets an `AWSALBCORS` cookie that must travel with the
websocket or the load balancer pins the socket to the wrong instance.

Timing, race control, weather, and the driver list are free. `CarData.z` and
`Position.z` are base64-wrapped raw deflate and only arrive when a Formula 1
TV subscription token is presented. No token is stored in this repository.
"""

from __future__ import annotations

import base64
import json
import zlib
from typing import Any
from urllib.parse import quote

from pitwall.live.messages import normalize_live_payload

RECORD_SEPARATOR = "\x1e"
NEGOTIATE_QUERY = "negotiate?negotiateVersion=1"

FREE_TOPICS = (
    "TimingData",
    "TimingAppData",
    "TimingStats",
    "DriverList",
    "RaceControlMessages",
    "WeatherData",
    "TrackStatus",
    "LapCount",
    "SessionInfo",
    "SessionStatus",
    "ExtrapolatedClock",
    "TeamRadio",
)
SUBSCRIPTION_TOPICS = ("CarData.z", "Position.z")

# CarData.z channel indexes published by the live timing feed.
# Channel 45 (DRS) is absent on the 2026 cars; callers treat a missing value as 0.
CAR_CHANNELS = {
    "0": "rpm",
    "2": "speed",
    "3": "n_gear",
    "4": "throttle",
    "5": "brake",
    "45": "drs",
}

TRACK_STATUS = {
    "1": {"flag": "GREEN", "category": "Flag", "message": "TRACK CLEAR"},
    "2": {"flag": "YELLOW", "category": "Flag", "message": "YELLOW"},
    "4": {"flag": None, "category": "SafetyCar", "message": "SAFETY CAR DEPLOYED"},
    "5": {"flag": "RED", "category": "Flag", "message": "RED FLAG"},
    "6": {"flag": None, "category": "SafetyCar", "message": "VIRTUAL SAFETY CAR DEPLOYED"},
    "7": {"flag": None, "category": "SafetyCar", "message": "VIRTUAL SAFETY CAR ENDING"},
}


def topics_for(*, subscription: bool) -> list[str]:
    topics = list(FREE_TOPICS)
    if subscription:
        topics.extend(SUBSCRIPTION_TOPICS)
    return topics


def handshake_frame() -> str:
    return json.dumps({"protocol": "json", "version": 1}, separators=(",", ":")) + RECORD_SEPARATOR


def subscribe_frame(topics: list[str], invocation_id: str = "0") -> str:
    payload = {"type": 1, "invocationId": invocation_id, "target": "Subscribe", "arguments": [topics]}
    return json.dumps(payload, separators=(",", ":")) + RECORD_SEPARATOR


def ping_frame() -> str:
    return json.dumps({"type": 6}, separators=(",", ":")) + RECORD_SEPARATOR


def iter_frames(buffer: str) -> tuple[list[dict[str, Any]], str]:
    """Split a websocket chunk on the record separator. The remainder is incomplete."""
    frames: list[dict[str, Any]] = []
    while RECORD_SEPARATOR in buffer:
        raw, buffer = buffer.split(RECORD_SEPARATOR, 1)
        raw = raw.strip()
        if not raw:
            continue
        frames.append(json.loads(raw))
    return frames, buffer


def decode_deflated(payload: str | dict[str, Any]) -> dict[str, Any]:
    """Decode a `.z` topic value: a JSON string of base64, or the base64 itself.

    The compressed bytes are raw deflate (no zlib or gzip header).
    """
    if isinstance(payload, dict):
        return payload
    text = payload.strip()
    if text.startswith("{") or text.startswith("["):
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
        if isinstance(parsed, str):
            text = parsed
    raw = base64.b64decode(text)
    inflated = zlib.decompress(raw, wbits=-15)
    decoded = json.loads(inflated)
    if not isinstance(decoded, dict):
        raise ValueError("Deflated SignalR payload was not a JSON object")
    return decoded


def deep_merge(base: Any, patch: Any) -> Any:
    """Merge a SignalR delta. `_kf` keys are transport metadata and are dropped."""
    if isinstance(patch, dict):
        if not isinstance(base, dict):
            base = {}
        merged = dict(base)
        for key, value in patch.items():
            if key == "_kf":
                continue
            merged[key] = deep_merge(merged.get(key), value)
        return merged
    return patch


def websocket_url(base_url: str, connection_token: str, subscription_token: str | None) -> str:
    root = base_url.replace("https://", "wss://").replace("http://", "ws://").rstrip("/")
    query = f"id={quote(connection_token, safe='')}"
    if subscription_token:
        query += f"&access_token={quote(subscription_token, safe='')}"
    return f"{root}?{query}"


def negotiate_request_url(base_url: str) -> str:
    return base_url.rstrip("/") + "/" + NEGOTIATE_QUERY


class LiveTimingMirror:
    """Fold SignalR snapshots and deltas into canonical Pitwall messages."""

    def __init__(self) -> None:
        self.state: dict[str, Any] = {}
        self.session_key = 0
        self.meeting_key = 0
        self.year = 0

    def apply(self, frame: dict[str, Any]) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        had_session = bool(self.session_key)
        emitted_drivers = False
        for topic, payload, stamp in updates_in(frame):
            decoded = decode_deflated(payload) if str(topic).endswith(".z") else _as_object(payload)
            if isinstance(decoded, dict):
                self.state[topic] = deep_merge(self.state.get(topic), decoded)
            else:
                self.state[topic] = decoded
            self._capture_identity()
            # DriverList deltas often carry only the field that changed. Emit the
            # merged car so a later "Line" patch cannot blank the name in ClickHouse.
            source: Any = decoded
            if topic in {"DriverList", "ExtrapolatedClock", "SessionStatus"} and isinstance(self.state.get(topic), dict):
                source = self.state[topic]
                if topic == "DriverList":
                    emitted_drivers = bool(self.session_key)
            events.extend(normalize_update(topic, source if isinstance(source, dict) else {}, stamp, self))
        # The opening DriverList often arrives before SessionInfo. Those rows are
        # dropped (no session key). Flush the merged list once the key is known.
        if (
            not had_session
            and self.session_key
            and not emitted_drivers
            and isinstance(self.state.get("DriverList"), dict)
        ):
            events.extend(_drivers(self.state["DriverList"], self))
        return [event for event in events if event is not None]

    def _capture_identity(self) -> None:
        info = self.state.get("SessionInfo")
        if not isinstance(info, dict):
            return
        self.session_key = _number(info.get("Key")) or self.session_key
        meeting = info.get("Meeting") if isinstance(info.get("Meeting"), dict) else {}
        self.meeting_key = _number(meeting.get("Key")) or self.meeting_key
        self.year = _year(str(info.get("StartDate") or "")) or self.year


def updates_in(frame: dict[str, Any]) -> list[tuple[str, Any, str]]:
    kind = frame.get("type")
    if kind == 3 and isinstance(frame.get("result"), dict):
        return [(topic, payload, "") for topic, payload in frame["result"].items()]
    if kind == 1 and frame.get("target") == "feed":
        arguments = frame.get("arguments") or []
        if len(arguments) >= 2:
            stamp = arguments[2] if len(arguments) > 2 and isinstance(arguments[2], str) else ""
            return [(str(arguments[0]), arguments[1], stamp)]
    return []


def normalize_update(
    topic: str, payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror
) -> list[dict[str, Any]]:
    if topic == "TimingData":
        return _timing_data(payload, stamp, mirror)
    if topic == "TimingAppData":
        return _stints(payload, stamp, mirror)
    if topic == "DriverList":
        return _drivers(payload, mirror)
    if topic == "SessionInfo":
        return _session(payload, mirror)
    if topic == "SessionStatus":
        return _session_status(payload, stamp, mirror)
    if topic == "ExtrapolatedClock":
        return _extrapolated_clock(payload, stamp, mirror)
    if topic == "RaceControlMessages":
        return _race_control(payload, mirror)
    if topic == "WeatherData":
        return _weather(payload, stamp, mirror)
    if topic == "TrackStatus":
        return _track_status(payload, stamp, mirror)
    if topic == "TeamRadio":
        return _team_radio(payload, mirror)
    if topic == "CarData.z":
        return _car_data(payload, mirror)
    if topic == "Position.z":
        return _position_z(payload, mirror)
    return []


def _timing_data(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for number, line in _lines(payload).items():
        if not isinstance(line, dict):
            continue
        driver = _number(number)
        when = _clock(stamp, mirror)
        if "Position" in line and _text(line.get("Position")):
            events.append(
                _emit(
                    "v1/position",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": driver,
                        "position": _number(line.get("Position")),
                        "date": when,
                    },
                )
            )
        gap = line.get("GapToLeader") if "GapToLeader" in line else None
        interval = line.get("IntervalToPositionAhead") if "IntervalToPositionAhead" in line else None
        if gap is not None or interval is not None:
            events.append(
                _emit(
                    "v1/intervals",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": driver,
                        "gap_to_leader": _blank_none(gap if not isinstance(gap, dict) else gap.get("Value")),
                        "interval": _blank_none(interval.get("Value") if isinstance(interval, dict) else interval),
                        "date": when,
                    },
                )
            )
        last = line.get("LastLapTime") if isinstance(line.get("LastLapTime"), dict) else None
        if last and last.get("Value"):
            duration = lap_seconds(str(last.get("Value")))
            lap_number = _number(last.get("Lap") or line.get("NumberOfLaps"))
            if duration is not None and lap_number:
                events.append(
                    _emit(
                        "v1/laps",
                        {
                            "session_key": mirror.session_key,
                            "meeting_key": mirror.meeting_key,
                            "driver_number": driver,
                            "lap_number": lap_number,
                            "date_start": when,
                            "date": when,
                            "lap_duration": duration,
                            "duration_sector_1": None,
                            "duration_sector_2": None,
                            "duration_sector_3": None,
                            "i1_speed": None,
                            "i2_speed": None,
                            "st_speed": None,
                            "is_pit_out_lap": bool(line.get("PitOut") or False),
                        },
                    )
                )
        if line.get("InPit") is True and when:
            events.append(
                _emit(
                    "v1/pit",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": driver,
                        "lap_number": _number(line.get("NumberOfLaps")) or 0,
                        "date": when,
                        "lane_duration": None,
                        "pit_duration": None,
                        "stop_duration": None,
                    },
                )
            )
    return events


def _clock(stamp: str, mirror: LiveTimingMirror) -> str:
    if stamp:
        return stamp
    info = mirror.state.get("SessionInfo")
    if isinstance(info, dict) and info.get("StartDate"):
        return str(info["StartDate"])
    return ""


def _stints(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    for number, line in _lines(payload).items():
        stints = line.get("Stints") if isinstance(line, dict) else None
        if not isinstance(stints, dict):
            continue
        for key, stint in stints.items():
            if not isinstance(stint, dict) or not stint.get("Compound"):
                continue
            start = _number(stint.get("StartLaps")) or 0
            total = _number(stint.get("TotalLaps")) or 0
            events.append(
                _emit(
                    "v1/stints",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": _number(number),
                        "stint_number": _number(key) + 1 if str(key).isdigit() else _number(key) or 1,
                        "compound": str(stint.get("Compound") or "").upper(),
                        "lap_start": start,
                        "lap_end": start + max(total, 1) - 1,
                        "tyre_age_at_start": 0 if str(stint.get("New")).lower() == "true" else start,
                        "date": _clock(stamp, mirror),
                    },
                )
            )
    return events


def _drivers(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    for number, driver in payload.items():
        if number == "_kf" or not isinstance(driver, dict):
            continue
        racing = _number(driver.get("RacingNumber") or number)
        if not racing:
            continue
        events.append(
            _emit(
                "v1/drivers",
                {
                    "session_key": mirror.session_key,
                    "meeting_key": mirror.meeting_key,
                    "driver_number": racing,
                    "broadcast_name": driver.get("BroadcastName") or "",
                    "full_name": driver.get("FullName") or driver.get("BroadcastName") or "",
                    "first_name": driver.get("FirstName") or "",
                    "last_name": driver.get("LastName") or "",
                    "name_acronym": driver.get("Tla") or driver.get("TLA") or "",
                    "team_name": driver.get("TeamName") or "",
                    "team_colour": str(driver.get("TeamColour") or driver.get("TeamColor") or "").replace("#", ""),
                    "date": "",
                },
            )
        )
    return events


def _session(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    if not payload:
        return []
    meeting = payload.get("Meeting") if isinstance(payload.get("Meeting"), dict) else {}
    circuit = meeting.get("Circuit") if isinstance(meeting.get("Circuit"), dict) else {}
    country = meeting.get("Country") if isinstance(meeting.get("Country"), dict) else {}
    start = payload.get("StartDate") or ""
    return [
        _emit(
            "v1/session",
            {
                "session_key": mirror.session_key,
                "meeting_key": mirror.meeting_key,
                "year": mirror.year or _year(start),
                "location": meeting.get("Location") or "",
                "country_name": country.get("Name") or "",
                "country_code": country.get("Code") or "",
                "circuit_short_name": circuit.get("ShortName") or "",
                "session_name": payload.get("Name") or "",
                "session_type": payload.get("Type") or "",
                "date_start": start,
                "date_end": payload.get("EndDate"),
                "gmt_offset": payload.get("GmtOffset") or "",
                "is_cancelled": False,
                "date": start,
            },
        )
    ]


def _race_control(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    messages = payload.get("Messages") if isinstance(payload, dict) else None
    rows = _values(messages)
    for row in rows:
        if not isinstance(row, dict) or not (row.get("Message") or row.get("Flag")):
            continue
        events.append(
            _emit(
                "v1/race_control",
                {
                    "session_key": mirror.session_key,
                    "meeting_key": mirror.meeting_key,
                    "driver_number": _number(row.get("RacingNumber")) or None,
                    "lap_number": _number(row.get("Lap")) or None,
                    "category": row.get("Category") or "",
                    "flag": row.get("Flag") or None,
                    "scope": row.get("Scope") or None,
                    "sector": _number(row.get("Sector")) or None,
                    "message": row.get("Message") or "",
                    "date": row.get("Utc") or "",
                },
            )
        )
    return events


def _weather(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    if not payload:
        return []
    when = _clock(stamp, mirror)
    if not when:
        return []
    return [
        _emit(
            "v1/weather",
            {
                "session_key": mirror.session_key,
                "meeting_key": mirror.meeting_key,
                "driver_number": 0,
                "date": when,
                "air_temperature": _float(payload.get("AirTemp")),
                "track_temperature": _float(payload.get("TrackTemp")),
                "humidity": _float(payload.get("Humidity")),
                "pressure": _float(payload.get("Pressure")),
                "rainfall": _number(payload.get("Rainfall")),
                "wind_direction": _number(payload.get("WindDirection")),
                "wind_speed": _float(payload.get("WindSpeed")),
            },
        )
    ]


def _session_status(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    status = str(payload.get("Status") or payload.get("status") or "").strip()
    if not status:
        return []
    return [
        _emit(
            "v1/clock",
            {
                "session_key": mirror.session_key,
                "meeting_key": mirror.meeting_key,
                "date": stamp,
                "clock_utc": None,
                "extrapolating": None,
                "remaining": None,
                "session_status": status,
            },
        )
    ]


def _extrapolated_clock(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    utc = str(payload.get("Utc") or payload.get("utc") or stamp or "")
    if not utc:
        return []
    return [
        _emit(
            "v1/clock",
            {
                "session_key": mirror.session_key,
                "meeting_key": mirror.meeting_key,
                "date": utc,
                "clock_utc": utc,
                "extrapolating": _flag(payload.get("Extrapolating") if "Extrapolating" in payload else payload.get("extrapolating")),
                "remaining": payload.get("Remaining") if "Remaining" in payload else payload.get("remaining"),
                "session_status": None,
            },
        )
    ]


def _track_status(payload: dict[str, Any], stamp: str, mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    mapped = TRACK_STATUS.get(str(payload.get("Status") or ""))
    if mapped is None:
        return []
    return [
        _emit(
            "v1/race_control",
            {
                "session_key": mirror.session_key,
                "meeting_key": mirror.meeting_key,
                "driver_number": None,
                "lap_number": None,
                "category": mapped["category"],
                "flag": mapped["flag"],
                "scope": "Track",
                "sector": None,
                "message": payload.get("Message") or mapped["message"],
                "date": _clock(stamp, mirror),
            },
        )
    ]


def _team_radio(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    for capture in _values(payload.get("Captures") if isinstance(payload, dict) else None):
        if not isinstance(capture, dict):
            continue
        events.append(
            _emit(
                "v1/race_control",
                {
                    "session_key": mirror.session_key,
                    "meeting_key": mirror.meeting_key,
                    "driver_number": _number(capture.get("RacingNumber")) or None,
                    "lap_number": None,
                    "category": "TeamRadio",
                    "flag": None,
                    "scope": None,
                    "sector": None,
                    "message": "TEAM RADIO",
                    "date": capture.get("Utc") or "",
                },
            )
        )
    return events


def _car_data(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    for entry in payload.get("Entries") or []:
        if not isinstance(entry, dict):
            continue
        when = entry.get("Utc") or ""
        cars = entry.get("Cars") if isinstance(entry.get("Cars"), dict) else {}
        for number, car in cars.items():
            channels = car.get("Channels") if isinstance(car, dict) else None
            if not isinstance(channels, dict):
                continue
            sample = {name: channels.get(index) for index, name in CAR_CHANNELS.items()}
            events.append(
                _emit(
                    "v1/telemetry",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": _number(number),
                        "date": when,
                        "distance": None,
                        "speed": _number(sample.get("speed")),
                        "throttle": _number(sample.get("throttle")),
                        "brake": _number(sample.get("brake")) or 0,
                        "n_gear": _number(sample.get("n_gear")),
                        "rpm": _number(sample.get("rpm")),
                        "drs": _number(sample.get("drs")) or 0,
                        "x": None,
                        "y": None,
                        "z": None,
                    },
                )
            )
    return events


def _position_z(payload: dict[str, Any], mirror: LiveTimingMirror) -> list[dict[str, Any]]:
    events = []
    for sample in payload.get("Position") or []:
        if not isinstance(sample, dict):
            continue
        when = sample.get("Timestamp") or ""
        entries = sample.get("Entries") if isinstance(sample.get("Entries"), dict) else {}
        for number, entry in entries.items():
            if not isinstance(entry, dict):
                continue
            x = _coord(entry.get("X"))
            y = _coord(entry.get("Y"))
            if x is None or y is None:
                continue
            events.append(
                _emit(
                    "v1/telemetry",
                    {
                        "session_key": mirror.session_key,
                        "meeting_key": mirror.meeting_key,
                        "driver_number": _number(number),
                        "date": when,
                        "distance": None,
                        "speed": None,
                        "throttle": None,
                        "brake": None,
                        "n_gear": None,
                        "rpm": None,
                        "drs": None,
                        "x": x,
                        "y": y,
                        "z": _coord(entry.get("Z")),
                    },
                )
            )
    return events


def _emit(topic: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    if not payload.get("session_key"):
        return None
    normalized = normalize_live_payload(topic, payload)
    if normalized is None:
        return None
    for key, value in payload.items():
        normalized.setdefault(key, value)
    return normalized


def lap_seconds(value: str) -> float | None:
    text = value.strip()
    if not text:
        return None
    try:
        if ":" in text:
            minutes, seconds = text.split(":", 1)
            return round(int(minutes) * 60 + float(seconds), 3)
        return round(float(text), 3)
    except ValueError:
        return None


def _lines(payload: dict[str, Any]) -> dict[str, Any]:
    lines = payload.get("Lines") if isinstance(payload, dict) else None
    return lines if isinstance(lines, dict) else {}


def _values(container: Any) -> list[Any]:
    if isinstance(container, dict):
        return [value for key, value in container.items() if key != "_kf"]
    if isinstance(container, list):
        return container
    return []


def _as_object(payload: Any) -> Any:
    if isinstance(payload, str):
        text = payload.strip()
        if text.startswith("{") or text.startswith("["):
            return json.loads(text)
    return payload


def _text(value: Any, key: str | None = None) -> str:
    if key and isinstance(value, dict):
        value = value.get(key)
    if value is None:
        return ""
    return str(value)


def _blank_none(value: Any) -> str | None:
    if value is None or value == "":
        return None
    return str(value)


def _number(value: Any) -> int:
    if value is None or value == "":
        return 0
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _flag(value: Any) -> bool | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes"}
    return bool(value)


def _coord(value: Any) -> float | None:
    """World coordinate. Missing values stay missing so a partial packet cannot land at the origin."""
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _year(value: str) -> int:
    if len(value) >= 4 and value[:4].isdigit():
        return int(value[:4])
    return 0
