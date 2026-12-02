{{ config(order_by='(session_key, date, message_id)', engine='MergeTree()') }}

select
    message_id,
    session_key,
    date,
    category,
    flag,
    scope,
    sector,
    message
from {{ ref('stg_live_race_control') }}
