select best_lap
from {{ ref('mart_lap_summary') }}
where session_key = 9165
  and driver_number = 1
  and abs(best_lap - 96.575) > 0.001
