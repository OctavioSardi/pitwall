import cors from "@fastify/cors";
import {
  CompareResponse,
  ConstructorStandingsResponse,
  HealthResponse,
  LapAnalysisResponse,
  PitsResponse,
  RacesResponse,
  ResultsResponse,
  RaceControlResponse,
  SeasonsResponse,
  SessionListResponse,
  SessionResponse,
  SessionStateResponse,
  SnapshotResponse,
  StandingsResponse,
  StintsResponse,
  StrategyResponse,
  TelemetryResponse,
  TimingResponse,
  WeatherResponse,
} from "@pitwall/contracts";
import { NotFoundError, type PitwallStore } from "@pitwall/data";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";

const SeasonQuery = z.object({ season: z.coerce.number().int() });
const DriverQuery = z.object({ driverNumber: z.coerce.number().int().optional() });
const CompareQuery = z.object({
  driverA: z.coerce.number().int(),
  driverB: z.coerce.number().int(),
});

export function buildApp(store: PitwallStore): FastifyInstance {
  const app = Fastify({ logger: false });
  app.register(cors, { origin: true });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof NotFoundError) {
      return reply.code(404).send({ error: error.message });
    }
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: "Invalid query", details: error.flatten() });
    }
    const message = error instanceof Error ? error.message : "Unexpected error";
    return reply.code(500).send({ error: message });
  });

  app.get("/health", async () => HealthResponse.parse(await store.health()));

  app.get("/v1/standings", async (request) => {
    const query = SeasonQuery.parse(request.query);
    return StandingsResponse.parse(await store.standings(query.season));
  });

  app.get("/v1/constructors", async (request) => {
    const query = SeasonQuery.parse(request.query);
    return ConstructorStandingsResponse.parse(await store.constructors(query.season));
  });

  app.get("/v1/races", async (request) => {
    const query = SeasonQuery.parse(request.query);
    return RacesResponse.parse(await store.races(query.season));
  });

  app.get("/v1/races/:season/:round/results", async (request) => {
    const params = z.object({ season: z.coerce.number().int(), round: z.coerce.number().int() }).parse(request.params);
    return ResultsResponse.parse(await store.results(params.season, params.round));
  });

  app.get("/v1/seasons", async () => SeasonsResponse.parse(await store.seasons()));

  app.get("/v1/sessions", async (request) => {
    const query = SeasonQuery.parse(request.query);
    return SessionListResponse.parse(await store.sessions(query.season));
  });

  app.get("/v1/sessions/current", async () => SessionStateResponse.parse(await store.currentSession()));

  app.get("/v1/sessions/:sessionKey", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    return SessionResponse.parse(await store.session(params.sessionKey));
  });

  app.get("/v1/sessions/:sessionKey/timing", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    return TimingResponse.parse(await store.timing(params.sessionKey));
  });

  app.get("/v1/sessions/:sessionKey/laps", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = DriverQuery.parse(request.query);
    return LapAnalysisResponse.parse(await store.laps(params.sessionKey, query.driverNumber));
  });

  app.get("/v1/sessions/:sessionKey/pits", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = DriverQuery.parse(request.query);
    return PitsResponse.parse(await store.pits(params.sessionKey, query.driverNumber));
  });

  app.get("/v1/sessions/:sessionKey/stints", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = DriverQuery.parse(request.query);
    return StintsResponse.parse(await store.stints(params.sessionKey, query.driverNumber));
  });

  app.get("/v1/sessions/:sessionKey/race-control", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    return RaceControlResponse.parse(await store.raceControl(params.sessionKey));
  });

  app.get("/v1/sessions/:sessionKey/weather", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    return WeatherResponse.parse(await store.weather(params.sessionKey));
  });

  app.get("/v1/sessions/:sessionKey/strategy", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = DriverQuery.parse(request.query);
    return StrategyResponse.parse(await store.strategy(params.sessionKey, query.driverNumber));
  });

  app.get("/v1/sessions/:sessionKey/telemetry", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = z
      .object({
        driverNumber: z.coerce.number().int().optional(),
        compareTo: z.coerce.number().int().optional(),
      })
      .parse(request.query);
    return TelemetryResponse.parse(await store.telemetry(params.sessionKey, query.driverNumber, query.compareTo));
  });

  app.get("/v1/sessions/:sessionKey/snapshot", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    return SnapshotResponse.parse(await store.snapshot(params.sessionKey));
  });

  app.get("/v1/sessions/:sessionKey/stream", async (request, reply) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const once = z.object({ once: z.coerce.number().int().optional() }).parse(request.query).once === 1;
    reply.hijack();
    const raw = reply.raw;
    raw.socket?.setNoDelay(true);
    raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Content-Encoding": "identity",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.write("retry: 3000\n\n");
    let previous = "";
    let inflight = false;
    const send = async () => {
      if (inflight) return;
      inflight = true;
      try {
        const snapshot = await store.snapshot(params.sessionKey);
        const body = JSON.stringify(SnapshotResponse.parse(snapshot));
        if (body !== previous) {
          raw.write(`event: snapshot\ndata: ${body}\n\n`);
          previous = body;
        } else {
          raw.write(": keepalive\n\n");
        }
      } finally {
        inflight = false;
      }
    };
    try {
      await send();
    } catch (error) {
      const message = error instanceof Error ? error.message : "stream failed";
      raw.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
    }
    if (once) {
      raw.end();
      return;
    }
    const timer = setInterval(() => {
      void send().catch(() => undefined);
    }, 500);
    request.raw.on("close", () => {
      clearInterval(timer);
      if (!raw.writableEnded) raw.end();
    });
  });

  app.get("/v1/sessions/:sessionKey/compare", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = CompareQuery.parse(request.query);
    return CompareResponse.parse(await store.compare(params.sessionKey, query.driverA, query.driverB));
  });

  app.post("/v1/internal/mcp-usage", async (request, reply) => {
    const expected = process.env.PITWALL_INTERNAL_TOKEN;
    if (expected) {
      const header = request.headers["x-pitwall-token"];
      const presented = Array.isArray(header) ? header[0] : header;
      if (presented !== expected) {
        return reply.code(401).send({ error: "unauthorized" });
      }
    }
    const body = z
      .object({
        toolName: z.string(),
        arguments: z.record(z.unknown()).optional(),
        success: z.boolean(),
        latencyMs: z.number().int(),
        error: z.string().nullable().optional(),
      })
      .parse(request.body);
    await recordUsage(body);
    return reply.code(204).send();
  });

  return app;
}

async function recordUsage(entry: {
  toolName: string;
  arguments?: Record<string, unknown>;
  success: boolean;
  latencyMs: number;
  error?: string | null;
}) {
  const dsn = process.env.POSTGRES_DSN;
  if (!dsn) return;
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: dsn });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO mcp_usage_logs (id, tool_name, arguments, success, latency_ms, error)
       VALUES (gen_random_uuid(), $1, $2::jsonb, $3, $4, $5)`,
      [entry.toolName, JSON.stringify(entry.arguments ?? {}), entry.success, entry.latencyMs, entry.error ?? null],
    );
  } finally {
    await client.end();
  }
}
