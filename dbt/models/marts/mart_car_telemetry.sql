{{ config(order_by='(session_key, driver_number, date)', engine='MergeTree()') }}

select
    session_key,
    driver_number,
    date,
    distance,
    speed,
    throttle,
    brake,
    n_gear as gear,
    rpm,
    drs
from {{ ref('stg_car_telemetry') }}
