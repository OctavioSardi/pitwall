from pitwall.analytics import build_catalog, summarize_laps
from pitwall.corpus import load_tables


def test_verstappen_best_clean_lap_and_catalog_contract() -> None:
    tables = load_tables()
    summary = summarize_laps(
        [lap for lap in tables["openf1_laps"] if lap["driver_number"] == 1]
    )[1]
    assert summary["best_lap"] == 96.575
    assert summary["best_lap_number"] == 61
    catalog = build_catalog(tables)
    assert catalog["standings"]["2024"]["standings"][0]["driverId"] == "max_verstappen"
    timing = catalog["sessions"]["9165"]["timing"]["rows"]
    assert timing[0]["driverNumber"] == 55
    assert timing[0]["acronym"] == "SAI"
    assert timing[0]["gapToLeader"] in (None, "0", "0.0")
    compare_ready = catalog["sessions"]["9165"]["laps"]["drivers"]
    verstappen = next(row for row in compare_ready if row["driverNumber"] == 1)
    leclerc = next(row for row in compare_ready if row["driverNumber"] == 16)
    assert verstappen["bestLap"] == 96.575
    assert leclerc["bestLap"] == 98.275
    assert round(leclerc["bestLap"] - verstappen["bestLap"], 3) == 1.7
