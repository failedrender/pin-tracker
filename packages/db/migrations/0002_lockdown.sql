-- The browser only ever talks to our own API, so Supabase's public roles get nothing.
-- This stands alone; it does not depend on the project's ensure_rls trigger.
do $$
declare
  obj record;
  has_roles boolean := (select count(*) = 2 from pg_roles where rolname in ('anon', 'authenticated'));
begin
  if not has_roles then
    raise exception 'Roles anon and authenticated do not exist. Is this a Supabase database?';
  end if;
  for obj in
    select c.oid::regclass as name, c.relkind from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S')
  loop
    if obj.relkind in ('r', 'p') then
      execute format('alter table %s enable row level security', obj.name);
    end if;
    execute format('revoke all on %s %s from anon, authenticated, public',
      case when obj.relkind = 'S' then 'sequence' else 'table' end, obj.name);
  end loop;
end $$;

-- Objects added by later migrations start locked too.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
