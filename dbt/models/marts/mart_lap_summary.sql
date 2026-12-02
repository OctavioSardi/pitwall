{{ config(order_by='(session_key, driver_number)', engine='MergeTree()') }}

select
    session_key,
    driver_number,
    count() as laps,
    countIf(lap_duration is not null and not is_pit_out_lap) as clean_laps,
    minIf(lap_duration, lap_duration is not null and not is_pit_out_lap) as best_lap,
    argMinIf(lap_number, lap_duration, lap_duration is not null and not is_pit_out_lap) as best_lap_number,
    avgIf(lap_duration, lap_duration is not null and not is_pit_out_lap) as avg_clean_lap
from {{ ref('stg_openf1_laps') }}
group by session_key, driver_number
