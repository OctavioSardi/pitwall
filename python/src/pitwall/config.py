"""Runtime configuration. Tokens come from the environment, never from the repo."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", env_file_encoding="utf-8")

    jolpica_base_url: str = "https://api.jolpi.ca/ergast/f1"
    openf1_base_url: str = "https://api.openf1.org/v1"
    openf1_token: str | None = None
    f1tv_subscription_token: str | None = None
    signalr_base_url: str = "https://livetiming.formula1.com/signalrcore"
    openf1_mqtt_host: str = "mqtt.openf1.org"
    openf1_mqtt_port: int = 8883
    openf1_max_per_second: float = 3
    openf1_max_per_minute: int = 30
    jolpica_max_per_second: float = 4
    jolpica_max_per_minute: int = 200

    clickhouse_host: str = "127.0.0.1"
    clickhouse_port: int = 8123
    clickhouse_user: str = "pitwall"
    clickhouse_password: str = "pitwall"
    clickhouse_database: str = "pitwall"

    postgres_dsn: str = "postgresql://pitwall:pitwall@127.0.0.1:5432/pitwall"
    # 127.0.0.1, not localhost: librdkafka prefers ::1 and an IPv4 SSH tunnel never answers there.
    redpanda_brokers: str = "127.0.0.1:19092"
    live_topic: str = "openf1.live"
    live_consumer_group: str = Field(
        default="pitwall-live",
        validation_alias=AliasChoices("LIVE_CONSUMER_GROUP", "PITWALL_LIVE_CONSUMER_GROUP"),
    )
    ingest_source: str = Field(
        default="api",
        validation_alias=AliasChoices("INGEST_SOURCE", "PITWALL_INGEST_SOURCE"),
    )
    season: int = Field(default=2026, validation_alias=AliasChoices("SEASON", "PITWALL_SEASON"))
    fastf1_cache_dir: str = Field(
        default=".fastf1-cache",
        validation_alias=AliasChoices("FASTF1_CACHE_DIR", "PITWALL_FASTF1_CACHE"),
    )
    pitwall_repo_root: str | None = None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    env_file = _discover_env_file()
    if env_file is None:
        return Settings()
    return Settings(_env_file=env_file)


def _discover_env_file() -> Path | None:
    from pitwall.paths import find_repo_root

    try:
        root = find_repo_root()
    except FileNotFoundError:
        candidate = Path.cwd() / ".env"
        return candidate if candidate.is_file() else None
    candidate = root / ".env"
    return candidate if candidate.is_file() else None
