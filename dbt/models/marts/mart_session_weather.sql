{{ config(order_by='(session_key, date)', engine='MergeTree()') }}

select
    session_key,
    date,
    air_temperature,
    track_temperature,
    humidity,
    rainfall,
    wind_direction,
    wind_speed
from {{ ref('stg_live_weather') }}
