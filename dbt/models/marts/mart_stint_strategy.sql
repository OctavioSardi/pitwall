{{ config(order_by='(session_key, driver_number, stint_number)', engine='MergeTree()') }}

select
    session_key,
    driver_number,
    stint_number,
    compound,
    lap_start,
    lap_end,
    tyre_age_at_start,
    lap_end - lap_start + 1 as stint_laps
from {{ ref('stg_openf1_stints') }}
