-- Leave emails (brief, Emails table):
--   Leave request: to the managers who can approve it (every active manager
--   except the person asking): who, dates, days, cover check result.
--   Leave approved or declined: to the person: dates, decision, the reason.
-- Emails are queued in the same transaction as the request or decision, so
-- none is lost; the send-emails server function sends the queue and retries.
-- The queue is in the private schema, which the API doesn't expose.

create table private.email_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  related_id uuid,
  to_email text not null,
  to_name text,
  subject text not null,
  body text not null,
  link_path text not null default '/',
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index email_outbox_waiting on private.email_outbox (created_at) where status in ('pending', 'sending');
alter table private.email_outbox enable row level security;
revoke all on private.email_outbox from public, anon, authenticated;

-- "Mon 21 Dec 2026" or "Mon 21 Dec – Wed 23 Dec 2026"
create function private.email_dates(p_start date, p_end date) returns text
language sql immutable set search_path = '' as $$
  select case when p_start = p_end then to_char(p_start, 'Dy FMDD Mon YYYY')
    when extract(year from p_start) = extract(year from p_end)
      then to_char(p_start, 'Dy FMDD Mon') || ' – ' || to_char(p_end, 'Dy FMDD Mon YYYY')
    else to_char(p_start, 'Dy FMDD Mon YYYY') || ' – ' || to_char(p_end, 'Dy FMDD Mon YYYY') end
$$;

-- "3 days", "1 day", "half a day (morning)"
create function private.email_days(r public.leave_requests) returns text
language sql immutable set search_path = '' as $$
  select case
    when r.start_date = r.end_date and r.start_part <> 'full' then 'half a day (' || r.start_part || ')'
    when r.days = 1 then '1 day'
    else trim(trailing '.' from trim(trailing '0' from r.days::text)) || ' days' end
$$;

create function private.queue_leave_emails() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_person public.employees;
  v_dates text := private.email_dates(new.start_date, new.end_date);
  v_days text := private.email_days(new);
  v_kind text := case when new.leave_type = 'unpaid' then 'unpaid leave' else 'holiday' end;
  v_short text;
  v_busy text;
  v_cover text;
begin
  if new.source <> 'portal' then return new; end if;
  select * into v_person from public.employees where id = new.employee_id;

  if tg_op = 'INSERT' and new.status = 'waiting' then
    select string_agg(to_char(c.day, 'Dy FMDD Mon') || ' (' || trim(trailing '.' from trim(trailing '0' from c.in_count::text)) || ' in)', ', ' order by c.day)
      into v_short
      from private.cover_days(new.start_date, new.end_date, new.start_part, new.end_part, null, null) c
      where c.in_count < c.minimum;
    select string_agg(distinct c.busy_label, ', ') into v_busy
      from private.cover_days(new.start_date, new.end_date, new.start_part, new.end_part, null, null) c
      where c.busy_label is not null;
    v_cover := case when v_short is null and v_busy is null then 'fine every day.'
      else concat_ws(' ', 'too few in on ' || v_short || '.', 'Busy week: ' || v_busy || '.') end;

    insert into private.email_outbox (kind, related_id, to_email, to_name, subject, body, link_path)
    select 'leave_request', new.id, m.email, m.first_name,
      'Leave request: ' || v_person.first_name || ', ' || v_dates,
      'Hi ' || m.first_name || E',\n\n'
        || v_person.first_name || ' ' || v_person.last_name || ' has asked for ' || v_kind || E'.\n\n'
        || 'Dates: ' || v_dates || E'\n'
        || 'Days: ' || v_days || E'\n'
        || 'Cover: ' || v_cover || E'\n\n'
        || 'Approve or decline it in the portal.',
      '/approvals'
    from public.employees m
    where m.is_manager and m.archived_at is null and m.email is not null and m.id <> new.employee_id;

  elsif tg_op = 'UPDATE' and old.status = 'waiting' and new.status in ('approved', 'declined')
        and v_person.email is not null and v_person.archived_at is null then
    insert into private.email_outbox (kind, related_id, to_email, to_name, subject, body, link_path)
    values ('leave_decided', new.id, v_person.email, v_person.first_name,
      case when new.status = 'approved' then 'Your leave is approved: ' else 'Your leave request is declined: ' end || v_dates,
      'Hi ' || v_person.first_name || E',\n\n'
        || 'Your ' || v_kind || ' for ' || v_dates || ' (' || v_days || ') has been '
        || new.status || E'.\n'
        || case when new.status = 'declined' then E'\nReason: ' || new.decline_reason || E'\n' else '' end
        || E'\nSee your leave in the portal.',
      '/leave/mine');
  end if;
  return new;
end $$;

create trigger leave_requests_emails after insert or update of status on public.leave_requests
  for each row execute function private.queue_leave_emails();

-- For the send-emails server function only: take a batch to send. A batch
-- left "sending" for 10 minutes (the function stopped) is taken again.
create function public.claim_emails(p_limit int default 20)
returns table (id uuid, to_email text, to_name text, subject text, body text, link_path text)
language sql security definer set search_path = '' as $$
  update private.email_outbox o set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
  where o.id in (
    select x.id from private.email_outbox x
    where (x.status = 'pending' or (x.status = 'sending' and x.claimed_at < now() - interval '10 minutes'))
    order by x.created_at limit least(greatest(p_limit, 1), 50)
    for update skip locked)
  returning o.id, o.to_email, o.to_name, o.subject, o.body, o.link_path
$$;

-- Marks one email sent, or puts it back to try again (gives up after 5 tries).
create function public.finish_email(p_id uuid, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update private.email_outbox set
    status = case when p_error is null then 'sent' when attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_error is null then now() end,
    last_error = left(p_error, 500)
  where id = p_id
$$;

revoke execute on function private.email_dates(date, date), private.email_days(public.leave_requests),
  private.queue_leave_emails() from public, anon, authenticated;
revoke execute on function public.claim_emails(int), public.finish_email(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_emails(int), public.finish_email(uuid, text) to service_role;
