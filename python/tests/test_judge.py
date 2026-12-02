from pitwall.eval.judge import judge_available, judge_case


def test_judge_is_skipped_without_an_api_key(monkeypatch) -> None:
    for key in ("PITWALL_JUDGE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    assert judge_available() is False
    assert judge_case({"id": "example", "rubric": "Name the leader."}, {"leader": "SAI"}) is None
