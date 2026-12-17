-- Staff read only their own data: the team balances list gives managers and
-- admins everyone, and anyone else only their own row.
create or replace function public.team_balances(p_year int)
returns table (employee_id uuid, first_name text, last_name text, allowance numeric, carried_over numeric,
  taken numeric, booked numeric, waiting numeric, unpaid numeric, days_left numeric)
language sql stable security definer set search_path = '' as $$
  select e.id, e.first_name, e.last_name, b.allowance, b.carried_over - b.carried_lapsed,
    b.taken, b.booked, b.waiting, b.unpaid, b.days_left
  from public.employees e
  cross join lateral private.balance(e.id, p_year) b
  where private.me() is not null and e.archived_at is null
    and (e.id = private.me() or private.is_manager() or private.is_admin())
  order by e.first_name, e.last_name
$$;
