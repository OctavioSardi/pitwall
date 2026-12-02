select
    season,
    round,
    position,
    points,
    wins,
    driver_id,
    driver_code,
    given_name,
    family_name,
    constructor_id,
    constructor_name
from {{ source('raw', 'driver_standings') }} final
