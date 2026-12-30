import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { Db } from "./client.ts";

const DIR = new URL("../migrations/", import.meta.url);

/** Apply migrations not yet recorded, all in one transaction. Applied files must never change. */
export async function migrate(db: Db): Promise<string[]> {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  return db.transaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(727001)");
    await tx.query(`create table if not exists schema_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
    const applied = new Map((await tx.query("select name, checksum from schema_migrations")).rows
      .map((r) => [r.name as string, r.checksum as string]));
    const ran: string[] = [];
    for (const name of files) {
      const text = readFileSync(new URL(name, DIR), "utf8").replaceAll("\r\n", "\n");
      const checksum = createHash("sha256").update(text).digest("hex");
      const previous = applied.get(name);
      if (previous === checksum) continue;
      if (previous) throw new Error(`Migration ${name} changed after it was applied. Add a new file instead.`);
      await db.script(tx, text);
      await tx.query("insert into schema_migrations (name, checksum) values ($1, $2)", [name, checksum]);
      ran.push(name);
    }
    return ran;
  });
}
