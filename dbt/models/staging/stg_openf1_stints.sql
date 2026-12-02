select
    session_key,
    driver_number,
    stint_number,
    compound,
    lap_start,
    lap_end,
    tyre_age_at_start
from {{ source('raw', 'openf1_stints') }} final
