CREATE TABLE IF NOT EXISTS seasons (
    season UInt16,
    url String,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (season);

CREATE TABLE IF NOT EXISTS races (
    season UInt16,
    round UInt8,
    race_name String,
    circuit_id String,
    circuit_name String,
    locality String,
    country String,
    latitude Nullable(Float64),
    longitude Nullable(Float64),
    date Date32,
    race_time Nullable(String),
    url String,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (season, round);

CREATE TABLE IF NOT EXISTS race_results (
    season UInt16,
    round UInt8,
    position Nullable(UInt16),
    position_text String,
    points Float64,
    driver_id String,
    driver_code Nullable(String),
    driver_number Nullable(UInt16),
    given_name String,
    family_name String,
    constructor_id String,
    constructor_name String,
    grid Nullable(UInt16),
    laps UInt16,
    status String,
    time_millis Nullable(UInt32),
    time_text Nullable(String),
    fastest_lap_rank Nullable(UInt16),
    fastest_lap_number Nullable(UInt16),
    fastest_lap_time Nullable(String),
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (season, round, driver_id);

CREATE TABLE IF NOT EXISTS driver_standings (
    season UInt16,
    round UInt8,
    position Nullable(UInt16),
    position_text String,
    points Float64,
    wins UInt16,
    driver_id String,
    driver_code Nullable(String),
    given_name String,
    family_name String,
    constructor_id String,
    constructor_name String,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (season, round, driver_id);

CREATE TABLE IF NOT EXISTS constructor_standings (
    season UInt16,
    round UInt8,
    position Nullable(UInt16),
    position_text String,
    points Float64,
    wins UInt16,
    constructor_id String,
    constructor_name String,
    nationality String,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (season, round, constructor_id);

CREATE TABLE IF NOT EXISTS openf1_sessions (
    session_key UInt32,
    meeting_key UInt32,
    year UInt16,
    location String,
    country_name String,
    country_code String,
    circuit_short_name String,
    session_name String,
    session_type String,
    date_start DateTime64(3, 'UTC'),
    date_end Nullable(DateTime64(3, 'UTC')),
    gmt_offset String,
    is_cancelled Bool,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key);

CREATE TABLE IF NOT EXISTS openf1_drivers (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    broadcast_name String,
    full_name String,
    first_name String,
    last_name String,
    name_acronym String,
    team_name String,
    team_colour String,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number);

CREATE TABLE IF NOT EXISTS openf1_laps (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    lap_number UInt16,
    date_start Nullable(DateTime64(3, 'UTC')),
    lap_duration Nullable(Float64),
    duration_sector_1 Nullable(Float64),
    duration_sector_2 Nullable(Float64),
    duration_sector_3 Nullable(Float64),
    i1_speed Nullable(UInt16),
    i2_speed Nullable(UInt16),
    st_speed Nullable(UInt16),
    is_pit_out_lap Bool,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number, lap_number);

CREATE TABLE IF NOT EXISTS openf1_stints (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    stint_number UInt8,
    compound String,
    lap_start UInt16,
    lap_end UInt16,
    tyre_age_at_start UInt16,
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number, stint_number);

CREATE TABLE IF NOT EXISTS openf1_pits (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    lap_number UInt16,
    date DateTime64(3, 'UTC'),
    lane_duration Nullable(Float64),
    pit_duration Nullable(Float64),
    stop_duration Nullable(Float64),
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number, lap_number, date);

CREATE TABLE IF NOT EXISTS openf1_positions (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    position UInt16,
    date DateTime64(3, 'UTC'),
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number, date);

CREATE TABLE IF NOT EXISTS openf1_intervals (
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    date DateTime64(3, 'UTC'),
    gap_to_leader Nullable(String),
    interval Nullable(String),
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, driver_number, date);

CREATE TABLE IF NOT EXISTS live_messages (
    message_id String,
    topic LowCardinality(String),
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    position Nullable(UInt16),
    gap_to_leader Nullable(String),
    interval Nullable(String),
    date DateTime64(3, 'UTC'),
    ingested_at DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (session_key, message_id);
