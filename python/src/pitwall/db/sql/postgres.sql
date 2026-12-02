CREATE TABLE IF NOT EXISTS pipeline_runs (
    id UUID PRIMARY KEY,
    pipeline TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    rows_written INTEGER,
    params JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT
);

CREATE TABLE IF NOT EXISTS session_catalog (
    source TEXT NOT NULL,
    session_key TEXT NOT NULL,
    season INTEGER,
    round INTEGER,
    name TEXT,
    session_type TEXT,
    start_time TIMESTAMPTZ,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (source, session_key)
);

CREATE TABLE IF NOT EXISTS evaluation_results (
    id UUID PRIMARY KEY,
    suite TEXT NOT NULL,
    case_name TEXT NOT NULL,
    passed BOOLEAN NOT NULL,
    score DOUBLE PRECISION,
    expected JSONB,
    actual JSONB,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_usage_logs (
    id UUID PRIMARY KEY,
    tool_name TEXT NOT NULL,
    arguments JSONB,
    success BOOLEAN,
    latency_ms INTEGER,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
