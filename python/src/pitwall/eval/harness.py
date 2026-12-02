"""Score MCP tool answers against frozen known results."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import yaml

from pitwall.paths import find_repo_root


def load_cases(path: Path | None = None) -> list[dict[str, Any]]:
    root = find_repo_root()
    case_path = path or (root / "evals" / "cases.yaml")
    payload = yaml.safe_load(case_path.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise ValueError("evals/cases.yaml must be a list")
    return payload


def lookup(payload: Any, path: str) -> Any:
    current = payload
    for part in path.split("."):
        if isinstance(current, list):
            current = current[int(part)]
        elif isinstance(current, dict):
            current = current[part]
        else:
            raise KeyError(path)
    return current


def check_expect(payload: Any, expectations: list[dict[str, Any]]) -> tuple[bool, str]:
    problems = []
    for expectation in expectations:
        path = expectation["path"]
        try:
            actual = lookup(payload, path)
        except (KeyError, IndexError, ValueError, TypeError) as exc:
            problems.append(f"{path}: missing ({exc})")
            continue
        if "equals" in expectation and actual != expectation["equals"]:
            problems.append(f"{path}: {actual!r} != {expectation['equals']!r}")
        if "contains" in expectation:
            if expectation["contains"] not in actual:
                problems.append(f"{path}: does not contain {expectation['contains']!r}")
        if "gte" in expectation and not (actual >= expectation["gte"]):
            problems.append(f"{path}: {actual!r} < {expectation['gte']!r}")
    return (not problems, "; ".join(problems))


def score_case(case: dict[str, Any], payload: Any) -> dict[str, Any]:
    passed, detail = check_expect(payload, case.get("expect") or [])
    return {
        "id": case["id"],
        "passed": passed,
        "details": detail,
        "expected": case.get("expect"),
        "actual": payload if not passed else {"ok": True},
    }


def wait_for_health(url: str, timeout: float = 20) -> None:
    deadline = time.monotonic() + timeout
    last_error = "not started"
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last_error = str(exc)
        time.sleep(0.2)
    raise RuntimeError(f"API health check failed: {last_error}")


def run_suite(*, persist: bool = False, port: int = 4017) -> dict[str, Any]:
    from pitwall.eval.mcp_stdio import start_api, start_mcp

    root = find_repo_root()
    api_dist = root / "apps" / "api" / "dist" / "index.js"
    mcp_dist = root / "apps" / "mcp" / "dist" / "index.js"
    if not api_dist.is_file() or not mcp_dist.is_file():
        raise FileNotFoundError(
            "Build the TypeScript apps first: pnpm --filter @pitwall/contracts build "
            "&& pnpm --filter @pitwall/data build && pnpm --filter @pitwall/api build "
            "&& pnpm --filter @pitwall/mcp build"
        )
    cases = load_cases()
    api = start_api(root, port)
    session = None
    results = []
    try:
        wait_for_health(f"http://127.0.0.1:{port}/health")
        session = start_mcp(root, f"http://127.0.0.1:{port}")
        listed = session.request("tools/list")
        names = [tool["name"] for tool in listed.get("tools", [])]
        for case in cases:
            if case["tool"] == "__tools_list__":
                payload = {"names": names}
            else:
                call = session.request(
                    "tools/call",
                    {"name": case["tool"], "arguments": case.get("arguments") or {}},
                )
                if call.get("isError"):
                    text = call.get("content", [{}])[0].get("text", "")
                    results.append(
                        {
                            "id": case["id"],
                            "passed": False,
                            "details": text,
                            "expected": case.get("expect"),
                            "actual": {"error": text},
                        }
                    )
                    continue
                text = call["content"][0]["text"]
                payload = json.loads(text)
            scored = score_case(case, payload)
            from pitwall.eval.judge import judge_available, judge_case

            if judge_available() and case.get("rubric"):
                scored["judge"] = judge_case(case, payload)
            results.append(scored)
    finally:
        if session:
            session.close()
        api.terminate()
        try:
            api.wait(timeout=5)
        except Exception:
            api.kill()
    report = {
        "suite": "mcp_fixtures",
        "passed": sum(1 for case in results if case["passed"]),
        "total": len(results),
        "cases": results,
    }
    report_path = root / "evals" / "report.json"
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if persist:
        from pitwall.config import get_settings
        from pitwall.db.postgres import RunLog

        RunLog(get_settings().postgres_dsn).record_evaluation(
            "mcp_fixtures",
            [
                {
                    "case_name": case["id"],
                    "passed": case["passed"],
                    "expected": case["expected"],
                    "actual": case["actual"],
                    "details": case["details"],
                }
                for case in results
            ],
        )
    return report
