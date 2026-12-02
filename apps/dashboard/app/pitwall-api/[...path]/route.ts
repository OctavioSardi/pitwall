export const dynamic = "force-dynamic";

const api = process.env.PITWALL_API_URL ?? "http://127.0.0.1:4000";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const params = await context.params;
  const url = new URL(request.url);
  const target = `${api.replace(/\/$/, "")}/${params.path.join("/")}${url.search}`;
  const response = await fetch(target, {
    cache: "no-store",
    headers: { accept: request.headers.get("accept") ?? "*/*" },
  });
  const headers = new Headers();
  const contentType = response.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  headers.set("cache-control", "no-cache, no-transform");
  return new Response(response.body, { status: response.status, headers });
}
