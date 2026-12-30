/** Fetch each saved test transaction again and confirm the fixture is what the chain returns. */
import { readdirSync, readFileSync } from "node:fs";
import { getTransactionResult, type TransactionResult } from "../src/index.ts";

const dir = new URL("../test/fixtures/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
const results = await Promise.all(files.map(async (file) => {
  const saved = JSON.parse(readFileSync(new URL(file, dir), "utf8")) as TransactionResult;
  const live = await getTransactionResult(file.replace(".json", ""));
  const same = saved.block_id === live.block_id && live.status === "Sealed" && live.execution === "Success"
    && JSON.stringify(saved.events) === JSON.stringify(live.events);
  console.log(`${same ? "match   " : "MISMATCH"} ${file.slice(0, 16)}… ${live.events.length} events`);
  return same;
}));
process.exitCode = files.length === 6 && results.every(Boolean) ? 0 : 1;
