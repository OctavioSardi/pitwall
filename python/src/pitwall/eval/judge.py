"""Optional rubric judge. Deterministic cases stay the pass/fail gate.

The judge runs only when an API key is configured. CI does not set one, so
the suite stays a fixture comparison and does not call a model.
"""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any

JUDGE_ENV_KEYS = ("PITWALL_JUDGE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY")


def judge_available() -> bool:
    return any(os.environ.get(key) for key in JUDGE_ENV_KEYS)


def judge_case(case: dict[str, Any], payload: Any) -> dict[str, Any] | None:
    """Score one case against its rubric. Returns None when no key or no rubric."""
    if not judge_available() or not case.get("rubric"):
        return None
    api_key = next(os.environ[key] for key in JUDGE_ENV_KEYS if os.environ.get(key))
    base = os.environ.get("PITWALL_JUDGE_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("PITWALL_JUDGE_MODEL", "gpt-4.1-mini")
    prompt = {
        "model": model,
        "temperature": 0,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You grade a Formula 1 tool answer against a rubric. "
                    "Reply with JSON {\"pass\": true|false, \"reason\": \"...\"} and nothing else."
                ),
            },
            {
                "role": "user",
                "content": json.dumps(
                    {"rubric": case["rubric"], "answer": payload},
                    default=str,
                ),
            },
        ],
    }
    request = urllib.request.Request(
        f"{base}/chat/completions",
        data=json.dumps(prompt).encode(),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = json.loads(response.read().decode())
        text = body["choices"][0]["message"]["content"]
        parsed = json.loads(text)
        return {"pass": bool(parsed.get("pass")), "reason": str(parsed.get("reason") or "")}
    except Exception as exc:
        return {"pass": False, "reason": f"judge request failed: {exc}"}
