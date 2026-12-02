import cors from "@fastify/cors";
import {
  CompareResponse,
  ConstructorStandingsResponse,
  HealthResponse,
  LapAnalysisResponse,
  PitsResponse,
  RacesResponse,
  ResultsResponse,
  SessionResponse,
  SessionStateResponse,
  StandingsResponse,
  StintsResponse,
  TimingResponse,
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

  app.get("/v1/sessions/:sessionKey/compare", async (request) => {
    const params = z.object({ sessionKey: z.coerce.number().int() }).parse(request.params);
    const query = CompareQuery.parse(request.query);
    return CompareResponse.parse(await store.compare(params.sessionKey, query.driverA, query.driverB));
  });

  app.post("/v1/internal/mcp-usage", async (request, reply) => {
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
