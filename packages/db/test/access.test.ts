import assert from "node:assert/strict";
import { test } from "node:test";
import { findPublicAccess, redact } from "../src/index.ts";
import { migrate } from "../src/migrate.ts";
import { migratedDb, supabaseLike } from "./local.ts";

test("migrations apply once and are safe to run again", async () => {
  const db = await supabaseLike();
  assert.deepEqual(await migrate(db), ["0001_init.sql", "0002_lockdown.sql"]);
  assert.deepEqual(await migrate(db), []);
  await db.close();
});

test("anon and authenticated can reach nothing", async () => {
  const db = await migratedDb();
  assert.deepEqual(await findPublicAccess(db), []);
  const { rows } = await db.query("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','v')");
  assert.ok(rows.length >= 18);
  for (const role of ["anon", "authenticated"]) for (const { relname } of rows) {
    await assert.rejects(db.transaction(async (tx) => {
      await tx.query(`set local role ${role}`);
      await tx.query(`select * from public.${relname} limit 1`);
    }), /permission denied/, `${role} read ${relname}`);
  }
  await db.close();
});

test("the access check catches real leaks", async () => {
  const db = await migratedDb();
  await db.query("grant select on pins to anon");
  await db.query("grant select (price) on sales to authenticated");
  await db.query("create policy open on pins for select using (true)");
  await db.query("alter table sales disable row level security");
  const found = (await findPublicAccess(db)).join("\n");
  for (const expected of ["anon has SELECT on pins", "authenticated has SELECT on column of sales", "policy open on pins", "row level security is off on sales"]) {
    assert.ok(found.includes(expected), expected);
  }
  await db.close();
});

test("tables added later start locked, and ensure_rls still exists", async () => {
  const db = await migratedDb();
  await db.query("create table later (id int)");
  assert.deepEqual(await findPublicAccess(db), []);
  assert.equal((await db.query("select 1 from pg_event_trigger where evtname = 'ensure_rls' and evtenabled = 'O'")).rows.length, 1);
  await db.close();
});

test("errors never reveal the connection string", () => {
  const url = "postgresql://postgres.abc:s3cret%21@host.pooler.supabase.com:5432/postgres";
  const out = redact(`failed for ${url} with s3cret! or s3cret%21 at host.pooler.supabase.com`, url);
  assert.ok(!/s3cret|pooler|abc/.test(out), out);
});
