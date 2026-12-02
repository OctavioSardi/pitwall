"""Polite request pacing for public F1 APIs.

OpenF1's free tier is 3 requests/second and 30 requests/minute. Jolpica is
paced more loosely. The limiter is synchronous and injectable so tests can
advance a fake clock instead of sleeping.
"""

from __future__ import annotations

import time
from collections.abc import Callable


class RateLimiter:
    def __init__(
        self,
        per_second: float,
        per_minute: int,
        clock: Callable[[], float] = time.monotonic,
        sleeper: Callable[[float], None] = time.sleep,
    ) -> None:
        if per_second <= 0:
            raise ValueError("per_second must be positive")
        if per_minute <= 0:
            raise ValueError("per_minute must be positive")
        self.min_interval = 1.0 / per_second
        self.per_minute = per_minute
        self.clock = clock
        self.sleeper = sleeper
        self._last: float | None = None
        self._hits: list[float] = []

    def acquire(self) -> None:
        while True:
            now = self.clock()
            delay = self.delay_at(now)
            if delay <= 0:
                self._last = now
                self._hits.append(now)
                return
            self.sleeper(delay)

    def delay_at(self, now: float) -> float:
        self._hits = [stamp for stamp in self._hits if now - stamp < 60]
        delay = 0.0
        if self._last is not None:
            delay = max(delay, self.min_interval - (now - self._last))
        if len(self._hits) >= self.per_minute:
            delay = max(delay, 60 - (now - self._hits[0]))
        return max(0.0, delay)
