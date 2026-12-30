/** An in-memory Postgres set up like a new Supabase project, including an ensure_rls trigger. */
import { PGlite } from "@electric-sql/pglite";
import type { Db } from "../src/index.ts";
import { migrate } from "../src/migrate.ts";

export async function supabaseLike(): Promise<Db> {
  const pg = await PGlite.create();
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create function rls_auto_enable() returns event_trigger language plpgsql as $$
    declare cmd record; begin
      for cmd in select * from pg_event_trigger_ddl_commands() where object_type = 'table' and schema_name = 'public' loop
        execute format('alter table %s enable row level security', cmd.object_identity);
      end loop; end $$;
    create event trigger ensure_rls on ddl_command_end when tag in ('CREATE TABLE') execute function rls_auto_enable();`);
  return {
    query: (text, params) => pg.query(text, params as any[]) as any,
    transaction: (work) => pg.transaction((tx) => work(tx as any)) as any,
    script: async (tx, text) => { await (tx as any).exec(text); },
    close: () => pg.close(),
  };
}

export async function migratedDb(): Promise<Db> {
  const db = await supabaseLike();
  await migrate(db);
  return db;
}
