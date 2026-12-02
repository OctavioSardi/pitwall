select
    season,
    round,
    position,
    position_text,
    points,
    driver_id,
    driver_code,
    driver_number,
    given_name,
    family_name,
    constructor_id,
    constructor_name,
    grid,
    laps,
    status,
    time_millis
from {{ source('raw', 'race_results') }} final
