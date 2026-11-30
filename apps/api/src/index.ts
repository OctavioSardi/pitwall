import { createStore } from "@pitwall/data";
import { buildApp } from "./app.js";

const port = Number(process.env.API_PORT ?? 4000);
const host = process.env.API_HOST ?? "0.0.0.0";
const app = buildApp(createStore());

app
  .listen({ port, host })
  .then(() => {
    process.stderr.write(`pitwall api listening on ${host}:${port}\n`);
  })
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(1);
  });
