select
    message_id,
    session_key,
    meeting_key,
    date,
    air_temperature,
    track_temperature,
    humidity,
    pressure,
    rainfall,
    wind_direction,
    wind_speed
from {{ source('raw', 'live_weather') }} final
