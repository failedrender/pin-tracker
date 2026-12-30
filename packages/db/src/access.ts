import type { Queryable } from "./client.ts";

/** Everything in `public` that a Supabase public role could touch. Must be empty. */
export async function findPublicAccess(db: Queryable): Promise<string[]> {
  const { rows } = await db.query(`
    with roles as (select rolname from pg_roles where rolname in ('anon', 'authenticated')),
    objects as (select oid, relname, relkind from pg_class
                where relnamespace = 'public'::regnamespace and relkind in ('r','p','v','m','S','f'))
    select r.rolname || ' has ' || p.privilege || ' on ' || o.relname as problem
      from roles r cross join objects o
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(privilege)
      where o.relkind <> 'S' and has_table_privilege(r.rolname, o.oid, p.privilege)
    union all
    select r.rolname || ' has ' || p.privilege || ' on column of ' || o.relname
      from roles r cross join objects o cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p(privilege)
      where o.relkind <> 'S' and not has_table_privilege(r.rolname, o.oid, p.privilege)
        and has_any_column_privilege(r.rolname, o.oid, p.privilege)
    union all
    select r.rolname || ' has ' || p.privilege || ' on sequence ' || o.relname
      from roles r cross join objects o cross join unnest(array['USAGE','SELECT','UPDATE']) p(privilege)
      where o.relkind = 'S' and has_sequence_privilege(r.rolname, o.oid, p.privilege)
    union all
    select 'row level security is off on ' || relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r','p') and not relrowsecurity
    union all
    select 'policy ' || policyname || ' on ' || tablename from pg_policies where schemaname = 'public'
    union all
    -- Trigger functions cannot be called directly, so ensure_rls's own function is not a way in.
    select r.rolname || ' can run function ' || f.oid::regprocedure::text
      from roles r cross join pg_proc f
      where f.pronamespace = 'public'::regnamespace
        and f.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
        and has_function_privilege(r.rolname, f.oid, 'EXECUTE')
    union all
    select 'role ' || n || ' is missing' from unnest(array['anon','authenticated']) n
      where n not in (select rolname from roles)`);
  return rows.map((r) => r.problem as string);
}
