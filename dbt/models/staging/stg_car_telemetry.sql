select
    session_key,
    driver_number,
    date,
    distance,
    speed,
    throttle,
    brake,
    n_gear,
    rpm,
    drs,
    x,
    y
from {{ source('raw', 'car_telemetry') }} final
