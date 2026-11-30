select 1 as missing
where (select count() from {{ ref('mart_driver_championship') }}) = 0
