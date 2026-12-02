import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { apiGet, logUsage } from "./api.js";

const server = new McpServer({ name: "pitwall", version: "0.1.0" });

function text(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
}

function register(
  name: string,
  description: string,
  inputSchema: Record<string, z.ZodTypeAny>,
  run: (args: Record<string, unknown>) => Promise<unknown>,
) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    const started = Date.now();
    try {
      const payload = await run(args as Record<string, unknown>);
      void logUsage({
        toolName: name,
        arguments: args as Record<string, unknown>,
        success: true,
        latencyMs: Date.now() - started,
      });
      return text(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void logUsage({
        toolName: name,
        arguments: args as Record<string, unknown>,
        success: false,
        latencyMs: Date.now() - started,
        error: message,
      });
      return { isError: true, content: [{ type: "text" as const, text: message }] };
    }
  });
}

register(
  "get_current_session_state",
  "Current or featured session: identity, source (live or historical), and the leader.",
  {},
  async () => apiGet("/v1/sessions/current"),
);

register(
  "get_live_timing",
  "Latest position, gap, interval, compound, pit count, and best lap for every car in a session. Uses the live feed when one has been ingested, otherwise the historical position trace.",
  { sessionKey: z.number().int().describe("OpenF1 session_key") },
  async ({ sessionKey }) => apiGet(`/v1/sessions/${sessionKey}/timing`),
);

register(
  "get_standings",
  "Driver championship standings after the latest loaded round of a season.",
  { season: z.number().int().describe("Season year, for example 2024") },
  async ({ season }) => apiGet(`/v1/standings?season=${season}`),
);

register(
  "get_constructor_standings",
  "Constructor championship standings after the latest loaded round of a season.",
  { season: z.number().int() },
  async ({ season }) => apiGet(`/v1/constructors?season=${season}`),
);

register(
  "get_race_results",
  "Official classified results for a season and round, from Jolpica.",
  { season: z.number().int(), round: z.number().int() },
  async ({ season, round }) => apiGet(`/v1/races/${season}/${round}/results`),
);

register(
  "analyze_laps",
  "Best lap, average clean lap, stint compounds, and pit count. Omit driverNumber for the whole session.",
  { sessionKey: z.number().int(), driverNumber: z.number().int().optional() },
  async ({ sessionKey, driverNumber }) => {
    const query = driverNumber === undefined ? "" : `?driverNumber=${driverNumber}`;
    return apiGet(`/v1/sessions/${sessionKey}/laps${query}`);
  },
);

register(
  "analyze_pits_and_stints",
  "Pit stops and tyre stints for one driver in a session.",
  { sessionKey: z.number().int(), driverNumber: z.number().int() },
  async ({ sessionKey, driverNumber }) => {
    const [pits, stints, laps] = await Promise.all([
      apiGet(`/v1/sessions/${sessionKey}/pits?driverNumber=${driverNumber}`),
      apiGet(`/v1/sessions/${sessionKey}/stints?driverNumber=${driverNumber}`),
      apiGet(`/v1/sessions/${sessionKey}/laps?driverNumber=${driverNumber}`),
    ]);
    const lap = (laps as { drivers: Array<{ pitStops: number }> }).drivers[0];
    return {
      sessionKey,
      driverNumber,
      pitStops: lap?.pitStops ?? (pits as { stops: unknown[] }).stops.length,
      stops: (pits as { stops: unknown[] }).stops,
      stints: (stints as { stints: unknown[] }).stints,
    };
  },
);

register(
  "get_race_control",
  "Race-control messages, the current track status, and how many safety cars were deployed.",
  { sessionKey: z.number().int().describe("OpenF1 session_key") },
  async ({ sessionKey }) => apiGet(`/v1/sessions/${sessionKey}/race-control`),
);

register(
  "get_session_weather",
  "Track temperature, air temperature, humidity, rainfall, and wind for a session.",
  { sessionKey: z.number().int() },
  async ({ sessionKey }) => apiGet(`/v1/sessions/${sessionKey}/weather`),
);

register(
  "get_stint_strategy",
  "Tyre stints and pit count for a session. Omit driverNumber for every car.",
  { sessionKey: z.number().int(), driverNumber: z.number().int().optional() },
  async ({ sessionKey, driverNumber }) => {
    const query = driverNumber === undefined ? "" : `?driverNumber=${driverNumber}`;
    return apiGet(`/v1/sessions/${sessionKey}/strategy${query}`);
  },
);

register(
  "get_driver_telemetry",
  "Downsampled car telemetry (speed, throttle, brake, gear, RPM, DRS, distance) for one driver, optionally compared with a second.",
  {
    sessionKey: z.number().int(),
    driverNumber: z.number().int(),
    compareTo: z.number().int().optional(),
  },
  async ({ sessionKey, driverNumber, compareTo }) => {
    const query = new URLSearchParams({ driverNumber: String(driverNumber) });
    if (compareTo !== undefined) query.set("compareTo", String(compareTo));
    return apiGet(`/v1/sessions/${sessionKey}/telemetry?${query.toString()}`);
  },
);

register(
  "compare_drivers",
  "Compare two drivers' best laps, average pace, compounds, and pit counts in one session. bestLapDelta is driver B minus driver A, in seconds.",
  { sessionKey: z.number().int(), driverA: z.number().int(), driverB: z.number().int() },
  async ({ sessionKey, driverA, driverB }) =>
    apiGet(`/v1/sessions/${sessionKey}/compare?driverA=${driverA}&driverB=${driverB}`),
);

const transport = new StdioServerTransport();
await server.connect(transport);
