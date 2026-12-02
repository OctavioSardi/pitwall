-- Optional ClickHouse Kafka engine sink. The default live path is the Python
-- consumer (pitwall live consume), which is easier to test and to make
-- idempotent. Do not run both against the same topic or rows will be inserted
-- twice (ReplacingMergeTree still collapses identical message_ids).
-- The broker address is substituted by `pitwall db init --kafka-engine`.

CREATE TABLE IF NOT EXISTS live_messages_kafka (
    message_id String,
    topic String,
    session_key UInt32,
    meeting_key UInt32,
    driver_number UInt16,
    position Nullable(UInt16),
    gap_to_leader Nullable(String),
    interval Nullable(String),
    date String
) ENGINE = Kafka
SETTINGS
    kafka_broker_list = '{{KAFKA_BROKER}}',
    kafka_topic_list = '{{KAFKA_TOPIC}}',
    kafka_group_name = 'pitwall_clickhouse_kafka',
    kafka_format = 'JSONEachRow',
    kafka_num_consumers = 1,
    kafka_handle_error_mode = 'stream';

CREATE MATERIALIZED VIEW IF NOT EXISTS live_messages_kafka_mv TO live_messages AS
SELECT
    message_id,
    topic,
    session_key,
    meeting_key,
    driver_number,
    position,
    gap_to_leader,
    interval,
    parseDateTime64BestEffort(date, 3, 'UTC') AS date,
    now64(3) AS ingested_at
FROM live_messages_kafka;
