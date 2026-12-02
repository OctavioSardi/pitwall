import pytest

from pitwall.eval.harness import run_suite


@pytest.mark.eval
def test_mcp_fixture_suite_passes() -> None:
    report = run_suite()
    failed = [case["id"] for case in report["cases"] if not case["passed"]]
    assert report["passed"] == report["total"], failed
