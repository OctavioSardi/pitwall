select
    session_key,
    driver_number,
    lap_number,
    date,
    lane_duration,
    stop_duration
from {{ source('raw', 'openf1_pits') }} final
