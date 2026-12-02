select
    message_id,
    session_key,
    meeting_key,
    date,
    driver_number,
    lap_number,
    category,
    flag,
    scope,
    sector,
    message
from {{ source('raw', 'live_race_control') }} final
