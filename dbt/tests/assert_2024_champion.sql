select driver_id, points
from {{ ref('mart_driver_championship') }}
where season = 2024
  and position = 1
  and (driver_id != 'max_verstappen' or points != 437)
