select
    season,
    round,
    position,
    points,
    wins,
    constructor_id,
    constructor_name,
    nationality
from {{ source('raw', 'constructor_standings') }} final
