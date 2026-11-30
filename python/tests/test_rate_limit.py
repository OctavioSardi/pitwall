from pitwall.rate_limit import RateLimiter


def test_minute_window_blocks_the_third_call() -> None:
    now = [0.0]
    sleeps: list[float] = []

    def clock() -> float:
        return now[0]

    def sleeper(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(per_second=100, per_minute=2, clock=clock, sleeper=sleeper)
    limiter.acquire()
    limiter.acquire()
    limiter.acquire()
    assert sleeps
    assert now[0] >= 60


def test_per_second_spacing() -> None:
    now = [0.0]

    def clock() -> float:
        return now[0]

    def sleeper(seconds: float) -> None:
        now[0] += seconds

    limiter = RateLimiter(per_second=2, per_minute=100, clock=clock, sleeper=sleeper)
    limiter.acquire()
    limiter.acquire()
    assert now[0] == 0.5
