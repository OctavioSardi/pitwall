select
    session_key,
    meeting_key,
    driver_number,
    lap_number,
    lap_duration,
    is_pit_out_lap,
    duration_sector_1,
    duration_sector_2,
    duration_sector_3
from {{ source('raw', 'openf1_laps') }} final
