{{ config(order_by='(season, round, driver_id)', engine='MergeTree()') }}

select
    results.season,
    results.round,
    races.race_name,
    races.date as race_date,
    results.position,
    results.position_text,
    results.points,
    results.driver_id,
    results.driver_code,
    results.given_name,
    results.family_name,
    results.constructor_id,
    results.constructor_name,
    results.grid,
    results.laps,
    results.status,
    results.time_millis
from {{ ref('stg_race_results') }} as results
left join {{ ref('stg_races') }} as races
    on results.season = races.season
    and results.round = races.round
