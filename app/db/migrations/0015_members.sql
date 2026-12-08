-- Users and roles screen: the people in a company, with their sign-in emails. app_auth.users isn't
-- readable by members, so this returns only the emails of people in a company the caller belongs to.
create or replace function company_member_list(cid uuid)
returns table (id uuid, user_id uuid, email text, role text, created_at text)
language sql stable security definer set search_path = public as $$
  select m.id, m.user_id, u.email::text, m.role, m.created_at::text
    from company_members m join app_auth.users u on u.id = m.user_id
   where m.company_id = cid and m.status = 'active' and has_company_role(cid);
$$;
