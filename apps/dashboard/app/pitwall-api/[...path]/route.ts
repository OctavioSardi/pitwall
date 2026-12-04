export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function apiBase() {
  const configured = process.env["PITWALL_API_URL"];
  return (configured && configured.length > 0 ? configured : "http://127.0.0.1:4000").replace(/\/$/, "");
}

function isEventStream(path: string[]) {
  return path.length >= 2 && path[path.length - 1] === "stream";
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const params = await context.params;
  const url = new URL(request.url);
  const stream = isEventStream(params.path);
  const target = `${apiBase()}/${params.path.map((segment) => encodeURIComponent(segment)).join("/")}${url.search}`;

  let response: Response;
  try {
    response = await fetch(target, {
      cache: "no-store",
      headers: {
        accept: stream ? "text/event-stream" : (request.headers.get("accept") ?? "*/*"),
      },
    });
  } catch {
    return Response.json({ error: "API unavailable" }, { status: 502 });
  }

  const headers = new Headers();
  const contentType = response.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  headers.set("cache-control", "no-cache, no-transform");
  // Caddy, Nginx, and Traefik buffer a gzip-encoded SSE body until the
  // compression buffer fills. identity tells them not to compress this stream.
  if (stream) {
    if (!contentType) headers.set("content-type", "text/event-stream");
    headers.set("content-encoding", "identity");
    headers.set("x-accel-buffering", "no");
    headers.set("connection", "keep-alive");
  }
  return new Response(response.body, { status: response.status, headers });
}
