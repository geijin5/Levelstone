-- The free beta takes a limited number of businesses (BETA_MAX_COMPANIES, read by the app and passed
-- in as p_max; null means no cap). The count has to happen here: setup runs as the signed-in user,
-- whose row-level security hides everyone else's companies. A transaction-scoped advisory lock
-- makes two people setting up at the same moment take turns, so the last place goes to one of them.
drop function if exists create_company(text, text);

create function create_company(p_name text, p_timezone text default 'America/New_York', p_max integer default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if app_auth.uid() is null then raise exception 'not signed in'; end if;
  if p_max is not null then
    perform pg_advisory_xact_lock(hashtext('create_company'));
    if (select count(*) from companies) >= p_max then
      raise exception 'beta_full' using errcode = 'P0001';
    end if;
  end if;
  insert into companies (name, timezone) values (p_name, p_timezone) returning id into cid;
  insert into company_members (company_id, user_id, role) values (cid, app_auth.uid(), 'admin');
  return cid;
end $$;

grant execute on function create_company(text, text, integer) to authenticated;
