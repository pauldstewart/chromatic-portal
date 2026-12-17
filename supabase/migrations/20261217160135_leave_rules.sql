-- Leave rules: counting days, balances, cover, and requesting/deciding leave.
-- Balances are always counted from the records, never typed in:
--   days left = allowance + carried over - taken - booked - waiting

-- The leave year that starts in p_year (1 January by default).
create function private.leave_year_range(p_year int, out year_start date, out year_end date)
language sql stable set search_path = '' as $$
  select d, (d + interval '1 year' - interval '1 day')::date
  from (select make_date(p_year, s.leave_year_start_month, s.leave_year_start_day) d
        from public.settings s where s.id = 1) x
$$;

create function private.leave_year_of(p_day date) returns int
language sql stable set search_path = '' as $$
  select case when p_day >= make_date(extract(year from p_day)::int, s.leave_year_start_month, s.leave_year_start_day)
    then extract(year from p_day)::int else extract(year from p_day)::int - 1 end
  from public.settings s where s.id = 1
$$;

-- The default use-by date for days carried into the leave year p_year.
create function private.default_use_by(p_year int) returns date
language sql stable set search_path = '' as $$
  select case when u >= r.year_start then u else (u + interval '1 year')::date end
  from public.settings s,
       private.leave_year_range(p_year) r,
       lateral (select make_date(extract(year from r.year_start)::int, s.carry_over_use_by_month,
          least(s.carry_over_use_by_day, extract(day from (make_date(extract(year from r.year_start)::int,
            s.carry_over_use_by_month, 1) + interval '1 month' - interval '1 day'))::int)) u) x
  where s.id = 1
$$;

-- Each counted day of a request. Only working days count (Monday to Friday);
-- weekends and closure days are skipped because closures are already
-- deducted. A first day of "afternoon only" or last day of "morning only"
-- counts 0.5; a single day can be full, morning or afternoon.
create function private.request_days(p_start date, p_end date, p_start_part text, p_end_part text)
returns table (day date, amount numeric, part text)
language sql stable set search_path = '' as $$
  select g.d::date,
    case
      when p_start = p_end then case when p_start_part = 'full' then 1.0 else 0.5 end
      when g.d = p_start and p_start_part = 'afternoon' then 0.5
      when g.d = p_end and p_end_part = 'morning' then 0.5
      else 1.0 end,
    case
      when p_start = p_end then p_start_part
      when g.d = p_start and p_start_part = 'afternoon' then 'afternoon'
      when g.d = p_end and p_end_part = 'morning' then 'morning'
      else 'full' end
  from generate_series(p_start, p_end, interval '1 day') g(d)
  where extract(isodow from g.d) < 6
    and not exists (select 1 from public.public_holidays h where h.day = g.d::date and h.is_closed)
$$;

create function public.count_leave_days(p_start date, p_end date, p_start_part text default 'full', p_end_part text default 'full')
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from private.request_days(p_start, p_end, p_start_part, p_end_part)
  where private.me() is not null
$$;

-- One person's balance for one leave year.
create function private.balance(p_employee uuid, p_year int)
returns table (
  allowance numeric, carried_over numeric, carry_over_use_by date, carried_lapsed numeric,
  closure_days numeric, taken numeric, booked numeric, waiting numeric, unpaid numeric, days_left numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start date; v_end date; v_today date := private.today();
  v_emp public.employees;
  v_allow numeric := 0; v_carried numeric := 0; v_use_by date;
  v_closed_past numeric := 0; v_closed_future numeric := 0;
  v_hol_past numeric := 0; v_hol_future numeric := 0; v_waiting numeric := 0; v_unpaid numeric := 0;
  v_used_by_use_by numeric := 0; v_lapsed numeric := 0;
begin
  select r.year_start, r.year_end into v_start, v_end from private.leave_year_range(p_year) r;
  select * into v_emp from public.employees where id = p_employee;
  if not found then return; end if;
  select a.allowance_days, a.carried_over, coalesce(a.carry_over_use_by, private.default_use_by(p_year))
    into v_allow, v_carried, v_use_by
    from public.allowances a where a.employee_id = p_employee and a.year = p_year;
  v_allow := coalesce(v_allow, 0); v_carried := coalesce(v_carried, 0);
  v_use_by := coalesce(v_use_by, private.default_use_by(p_year));

  -- Closure days while the person is employed come off their allowance.
  select coalesce(sum(case when h.day < v_today then 1 else 0 end), 0),
         coalesce(sum(case when h.day >= v_today then 1 else 0 end), 0)
    into v_closed_past, v_closed_future
  from public.public_holidays h
  where h.is_closed and h.day between v_start and v_end and extract(isodow from h.day) < 6
    and (v_emp.start_date is null or h.day >= v_emp.start_date)
    and (v_emp.end_date is null or h.day <= v_emp.end_date);

  select
    coalesce(sum(d.amount) filter (where r.leave_type = 'holiday' and r.status = 'approved' and d.day < v_today), 0),
    coalesce(sum(d.amount) filter (where r.leave_type = 'holiday' and r.status = 'approved' and d.day >= v_today), 0),
    coalesce(sum(d.amount) filter (where r.leave_type = 'holiday' and r.status = 'waiting'), 0),
    coalesce(sum(d.amount) filter (where r.leave_type = 'unpaid' and r.status = 'approved'), 0),
    coalesce(sum(d.amount) filter (where r.leave_type = 'holiday' and r.status = 'approved' and d.day <= v_use_by), 0)
  into v_hol_past, v_hol_future, v_waiting, v_unpaid, v_used_by_use_by
  from public.leave_requests r
  cross join lateral private.request_days(r.start_date, r.end_date, r.start_part, r.end_part) d
  where r.employee_id = p_employee and r.status in ('approved', 'waiting')
    and d.day between v_start and v_end;

  -- Carried-over days left unused after the use-by date lapse.
  if v_today > v_use_by and v_carried > 0 then
    v_used_by_use_by := v_used_by_use_by + (
      select count(*) from public.public_holidays h
      where h.is_closed and h.day between v_start and v_use_by and extract(isodow from h.day) < 6
        and (v_emp.start_date is null or h.day >= v_emp.start_date));
    v_lapsed := greatest(v_carried - v_used_by_use_by, 0);
  end if;

  return query select v_allow, v_carried, v_use_by, v_lapsed,
    v_closed_past + v_closed_future,
    v_closed_past + v_hol_past, v_closed_future + v_hol_future, v_waiting, v_unpaid,
    v_allow + v_carried - v_lapsed - (v_closed_past + v_hol_past) - (v_closed_future + v_hol_future) - v_waiting;
end $$;

-- My balance, or anyone's for managers and admins.
create function public.leave_balance(p_employee uuid, p_year int)
returns table (
  allowance numeric, carried_over numeric, carry_over_use_by date, carried_lapsed numeric,
  closure_days numeric, taken numeric, booked numeric, waiting numeric, unpaid numeric, days_left numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.me() is null or not (p_employee = private.me() or private.is_manager() or private.is_admin()) then
    raise exception 'You can only see your own balance.' using errcode = '42501';
  end if;
  return query select * from private.balance(p_employee, p_year);
end $$;

-- Days left for everyone, for the team calendar and balances table.
create function public.team_balances(p_year int)
returns table (employee_id uuid, first_name text, last_name text, allowance numeric, carried_over numeric,
  taken numeric, booked numeric, waiting numeric, unpaid numeric, days_left numeric)
language sql stable security definer set search_path = '' as $$
  select e.id, e.first_name, e.last_name, b.allowance, b.carried_over - b.carried_lapsed,
    b.taken, b.booked, b.waiting, b.unpaid, b.days_left
  from public.employees e
  cross join lateral private.balance(e.id, p_year) b
  where private.me() is not null and e.archived_at is null
  order by e.first_name, e.last_name
$$;

-- Who is off on each day between two dates. Notes and decline reasons are
-- left out; sickness only for managers.
create function public.team_calendar(p_from date, p_to date)
returns table (employee_id uuid, day date, kind text, part text, status text)
language sql stable security definer set search_path = '' as $$
  select r.employee_id, d.day, r.leave_type, d.part, r.status
  from public.leave_requests r
  cross join lateral private.request_days(r.start_date, r.end_date, r.start_part, r.end_part) d
  where private.me() is not null and r.status in ('approved', 'waiting')
    and r.start_date <= p_to and r.end_date >= p_from and d.day between p_from and p_to
  union all
  select s.employee_id, s.day, 'sick', s.part, 'recorded'
  from public.sick_days s
  where private.is_manager() and s.day between p_from and p_to
  order by 2, 1
$$;

-- People in on a working day: everyone employed, less anyone off. Waiting
-- requests count as off. p_extra adds a request not yet saved.
create function private.cover_days(p_start date, p_end date, p_start_part text, p_end_part text,
  p_employee uuid, p_ignore_request uuid default null)
returns table (day date, in_count numeric, minimum int, busy_label text)
language sql stable security definer set search_path = '' as $$
  with req as (
    select * from private.request_days(p_start, p_end, p_start_part, p_end_part)
  ),
  staff as (
    select q.day, count(*)::numeric n from req q
    join public.employees e on e.archived_at is null
      and (e.start_date is null or e.start_date <= q.day) and (e.end_date is null or e.end_date >= q.day)
    group by q.day
  ),
  off as (
    select x.day, x.employee_id, least(sum(x.amount), 1) amount from (
      select d.day, r.employee_id, d.amount
      from public.leave_requests r
      cross join lateral private.request_days(r.start_date, r.end_date, r.start_part, r.end_part) d
      where r.status in ('approved', 'waiting') and r.start_date <= p_end and r.end_date >= p_start
        and (p_ignore_request is null or r.id <> p_ignore_request)
      union all
      select s.day, s.employee_id, case when s.part = 'half' then 0.5 else 1 end
      from public.sick_days s where s.day between p_start and p_end
      union all
      select q.day, p_employee, q.amount from req q where p_employee is not null
    ) x
    join public.employees e on e.id = x.employee_id and e.archived_at is null
    group by x.day, x.employee_id
  )
  select q.day, coalesce(st.n, 0) - coalesce((select sum(o.amount) from off o where o.day = q.day), 0),
    s.min_cover,
    (select string_agg(b.label, ', ') from public.busy_weeks b where q.day between b.start_date and b.end_date)
  from req q
  left join staff st on st.day = q.day
  cross join public.settings s
  where s.id = 1
  order by q.day
$$;

-- Days a request would leave fewer than the minimum in, or fall in a busy week.
create function public.cover_check(p_start date, p_end date, p_start_part text default 'full',
  p_end_part text default 'full', p_employee uuid default null)
returns table (day date, in_count numeric, minimum int, busy_label text)
language sql stable security definer set search_path = '' as $$
  select c.* from private.cover_days(p_start, p_end, p_start_part, p_end_part,
    coalesce(p_employee, private.me())) c
  where private.me() is not null and (c.in_count < c.minimum or c.busy_label is not null)
$$;

-- Cover for a request already saved (for the manager's Leave requests page).
create function public.request_cover_check(p_request uuid)
returns table (day date, in_count numeric, minimum int, busy_label text)
language sql stable security definer set search_path = '' as $$
  select c.* from public.leave_requests r
  cross join lateral private.cover_days(r.start_date, r.end_date, r.start_part, r.end_part,
    r.employee_id, r.id) c
  where r.id = p_request and (r.employee_id = private.me() or private.is_manager())
    and (c.in_count < c.minimum or c.busy_label is not null)
$$;

create function public.request_leave(p_type text, p_start date, p_end date,
  p_start_part text default 'full', p_end_part text default 'full', p_note text default null)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.me();
  v_emp public.employees;
  v_days numeric;
  v_row public.leave_requests;
  v_rule text;
begin
  if v_me is null then raise exception 'Sign in again to request leave.' using errcode = '42501'; end if;
  select * into v_emp from public.employees where id = v_me;
  if p_type not in ('holiday', 'unpaid') then raise exception 'Choose Holiday or Unpaid.'; end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'The last day must be on or after the first day.';
  end if;
  if p_start = p_end then p_end_part := 'full'; end if;
  if p_start < p_end and p_start_part = 'morning' then
    raise exception 'The first day can be a full day or the afternoon only.';
  end if;
  if private.leave_year_of(p_start) <> private.leave_year_of(p_end) then
    raise exception 'Split this into two requests, one for each leave year.';
  end if;
  if p_start < private.today() - 31 then
    raise exception 'That date is too far back. Ask a manager to add it.';
  end if;
  if (v_emp.start_date is not null and p_start < v_emp.start_date)
     or (v_emp.end_date is not null and p_end > v_emp.end_date) then
    raise exception 'Those dates are outside your time with us.';
  end if;
  if exists (
    select 1 from public.leave_requests r
    cross join lateral private.request_days(r.start_date, r.end_date, r.start_part, r.end_part) d
    join private.request_days(p_start, p_end, p_start_part, p_end_part) n on n.day = d.day
    where r.employee_id = v_me and r.status in ('waiting', 'approved')
      and (d.part = 'full' or n.part = 'full' or d.part = n.part)
  ) then
    raise exception 'You already have leave on one of those days.';
  end if;
  select coalesce(sum(amount), 0) into v_days from private.request_days(p_start, p_end, p_start_part, p_end_part);
  if v_days = 0 then raise exception 'Those dates are all weekends or closure days, so there is nothing to book.'; end if;

  select cover_rule into v_rule from public.settings where id = 1;
  if v_rule = 'stop' and exists (
    select 1 from private.cover_days(p_start, p_end, p_start_part, p_end_part, v_me)
    where in_count < minimum or busy_label is not null
  ) then
    raise exception 'Too few people would be in on one of those days. Pick other dates or talk to a manager.';
  end if;

  insert into public.leave_requests (employee_id, leave_type, start_date, end_date, start_part, end_part,
    days, note, requested_by)
  values (v_me, p_type, p_start, p_end, p_start_part, p_end_part, v_days, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  perform private.audit('leave_requested', 'leave_requests', v_row.id::text,
    jsonb_build_object('type', p_type, 'start', p_start, 'end', p_end, 'days', v_days));
  return v_row;
end $$;

-- Staff cancel their own waiting request; cancelling approved leave needs a manager.
create function public.cancel_leave(p_request uuid) returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_row public.leave_requests;
begin
  select * into v_row from public.leave_requests where id = p_request for update;
  if not found or v_me is null or not (v_row.employee_id = v_me or private.is_manager()) then
    raise exception 'That request can''t be found.' using errcode = '42501';
  end if;
  if v_row.status = 'approved' and not private.is_manager() then
    raise exception 'Ask a manager to cancel approved leave.' using errcode = '42501';
  end if;
  if v_row.status not in ('waiting', 'approved') then
    raise exception 'That request is already %.', v_row.status;
  end if;
  update public.leave_requests set status = 'cancelled', cancelled_by = v_me, cancelled_at = now()
  where id = p_request returning * into v_row;
  perform private.audit('leave_cancelled', 'leave_requests', p_request::text, '{}'::jsonb);
  return v_row;
end $$;

-- Managers approve or decline. A decline needs a reason; a manager's own
-- request goes to another manager.
create function public.decide_leave(p_request uuid, p_approve boolean, p_reason text default null)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_row public.leave_requests;
begin
  if not private.is_manager() then
    raise exception 'Only managers can approve or decline leave.' using errcode = '42501';
  end if;
  select * into v_row from public.leave_requests where id = p_request for update;
  if not found then raise exception 'That request can''t be found.'; end if;
  if v_row.employee_id = v_me then
    raise exception 'Another manager needs to decide your own request.' using errcode = '42501';
  end if;
  if v_row.status <> 'waiting' then raise exception 'That request has already been decided.'; end if;
  if not p_approve and length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Add a reason so they know why.';
  end if;
  update public.leave_requests
  set status = case when p_approve then 'approved' else 'declined' end,
      decided_by = v_me, decided_at = now(),
      decline_reason = case when p_approve then null else btrim(p_reason) end
  where id = p_request returning * into v_row;
  perform private.audit(case when p_approve then 'leave_approved' else 'leave_declined' end,
    'leave_requests', p_request::text, '{}'::jsonb);
  return v_row;
end $$;

-- The Set your password page records that the person now has a password.
create function public.mark_password_set() returns void
language sql security definer set search_path = '' as $$
  update public.employees set password_set_at = now()
  where auth_user_id = auth.uid() and archived_at is null;
$$;

-- Admin-only: ends every session of a person being archived.
create function public.admin_end_sessions(p_auth_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from auth.sessions where user_id = p_auth_user;
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function
  public.count_leave_days(date, date, text, text),
  public.leave_balance(uuid, int),
  public.team_balances(int),
  public.team_calendar(date, date),
  public.cover_check(date, date, text, text, uuid),
  public.request_cover_check(uuid),
  public.request_leave(text, date, date, text, text, text),
  public.cancel_leave(uuid),
  public.decide_leave(uuid, boolean, text),
  public.mark_password_set()
to authenticated;
grant execute on function public.admin_end_sessions(uuid) to service_role;
grant execute on function private.me(), private.is_manager(), private.is_payroll(), private.is_admin(),
  private.today(), private.leave_year_range(int), private.leave_year_of(date), private.default_use_by(int)
to authenticated, service_role;
