import { createServer } from "node:http";
import { connect, redact } from "@pin-tracker/db";
import { Indexer } from "./indexer.ts";

const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`);
  return value;
};

try {
  const db = connect();
  const indexer = new Indexer(db, {
    hoursBack: number("START_HOURS_BACK", 24), pollMs: number("POLL_SECONDS", 10) * 1000, concurrency: Math.max(1, number("CONCURRENCY", 8)),
  });
  const server = createServer((req, res) => {
    if (req.url !== "/health") { res.writeHead(404).end(); return; }
    const health = indexer.health();
    res.writeHead(health.status === "stopped" ? 503 : 200, { "content-type": "application/json" }).end(JSON.stringify(health));
  }).listen(number("HEALTH_PORT", 8080));
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  try { await indexer.run(stop.signal); } finally { server.close(); await db.close(); }
} catch (err) {
  console.error(redact((err as Error).message));
  process.exitCode = 1;
}
