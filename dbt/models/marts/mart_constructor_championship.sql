{{ config(order_by='(season, constructor_id)', engine='MergeTree()') }}

with latest as (
    select season, max(round) as round
    from {{ ref('stg_constructor_standings') }}
    group by season
)
select standings.*
from {{ ref('stg_constructor_standings') }} as standings
inner join latest
    on standings.season = latest.season
    and standings.round = latest.round
