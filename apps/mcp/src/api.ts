export async function apiGet(path: string): Promise<unknown> {
  const base = (process.env.PITWALL_API_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");
  const response = await fetch(`${base}${path}`);
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? `API ${response.status} for ${path}`);
  }
  return body;
}

export async function logUsage(entry: {
  toolName: string;
  arguments: Record<string, unknown>;
  success: boolean;
  latencyMs: number;
  error?: string;
}) {
  const base = process.env.PITWALL_API_URL;
  if (!base) return;
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.PITWALL_INTERNAL_TOKEN) headers["x-pitwall-token"] = process.env.PITWALL_INTERNAL_TOKEN;
    await fetch(`${base.replace(/\/$/, "")}/v1/internal/mcp-usage`, {
      method: "POST",
      headers,
      body: JSON.stringify(entry),
    });
  } catch {
    // Usage logging is best-effort and must not fail a tool call.
  }
}
