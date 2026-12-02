{{ config(order_by='(session_key, driver_number, lap_number)', engine='MergeTree()') }}

select
    session_key,
    driver_number,
    lap_number,
    date,
    lane_duration,
    stop_duration
from {{ ref('stg_openf1_pits') }}
