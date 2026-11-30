from pitwall.eval.harness import check_expect, score_case


def test_expectations_fail_closed() -> None:
    passed, detail = check_expect(
        {"standings": [{"driverId": "norris", "points": 374}]},
        [{"path": "standings.0.driverId", "equals": "max_verstappen"}],
    )
    assert not passed
    assert "norris" in detail


def test_score_case_passes_a_matching_payload() -> None:
    case = {
        "id": "example",
        "expect": [{"path": "names", "contains": "get_standings"}],
    }
    result = score_case(case, {"names": ["get_standings", "get_live_timing"]})
    assert result["passed"] is True
