select
    season,
    round,
    race_name,
    circuit_id,
    circuit_name,
    locality,
    country,
    date,
    race_time
from {{ source('raw', 'races') }} final
