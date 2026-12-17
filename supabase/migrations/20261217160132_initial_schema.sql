-- Chromatic staff portal: tables, row-level security, storage buckets.
-- Every rule about who can see what lives here, not in the screens.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.settings (
  id int primary key default 1 check (id = 1),
  leave_year_start_month int not null default 1 check (leave_year_start_month between 1 and 12),
  leave_year_start_day int not null default 1 check (leave_year_start_day between 1 and 28),
  carry_over_limit numeric(4,1) not null default 5
    check (carry_over_limit >= 0 and carry_over_limit * 2 = trunc(carry_over_limit * 2)),
  carry_over_use_by_month int not null default 3 check (carry_over_use_by_month between 1 and 12),
  carry_over_use_by_day int not null default 31 check (carry_over_use_by_day between 1 and 31),
  min_cover int not null default 2 check (min_cover >= 0),
  cover_rule text not null default 'warn' check (cover_rule in ('warn', 'stop')),
  updated_at timestamptz not null default now()
);
insert into public.settings default values;

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  first_name text not null check (length(btrim(first_name)) between 1 and 80),
  last_name text not null default '' check (length(last_name) <= 80),
  email text check (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  job_title text check (length(job_title) <= 80),
  employee_number text check (length(employee_number) between 1 and 20),
  start_date date,
  end_date date,
  days_per_week numeric(2,1) not null default 5
    check (days_per_week > 0 and days_per_week <= 7 and days_per_week * 2 = trunc(days_per_week * 2)),
  is_manager boolean not null default false,
  is_payroll boolean not null default false,
  is_admin boolean not null default false,
  password_set_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create unique index employees_email_key on public.employees (lower(email)) where email is not null;
create unique index employees_number_key on public.employees (employee_number) where employee_number is not null;

-- Home address and date of birth: admins only, kept apart from employees.
create table public.employee_private (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  address_line1 text check (length(address_line1) <= 120),
  address_line2 text check (length(address_line2) <= 120),
  town text check (length(town) <= 80),
  postcode text check (length(postcode) <= 10),
  date_of_birth date,
  updated_at timestamptz not null default now()
);

create table public.allowances (
  employee_id uuid not null references public.employees(id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  allowance_days numeric(4,1) not null
    check (allowance_days >= 0 and allowance_days * 2 = trunc(allowance_days * 2)),
  carried_over numeric(4,1) not null default 0
    check (carried_over >= 0 and carried_over * 2 = trunc(carried_over * 2)),
  carry_over_use_by date,
  updated_at timestamptz not null default now(),
  primary key (employee_id, year)
);

create table public.public_holidays (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  name text not null,
  is_closed boolean not null default false,
  source text not null default 'gov.uk',
  updated_at timestamptz not null default now()
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  leave_type text not null check (leave_type in ('holiday', 'unpaid')),
  start_date date not null,
  end_date date not null,
  -- One day: full, morning or afternoon. Several days: the first day is full
  -- or afternoon only, the last day full or morning only.
  start_part text not null default 'full' check (start_part in ('full', 'morning', 'afternoon')),
  end_part text not null default 'full' check (end_part in ('full', 'morning')),
  days numeric(5,1) not null check (days >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'declined', 'cancelled')),
  note text check (length(note) <= 1000),
  source text not null default 'portal' check (source in ('portal', 'import')),
  requested_by uuid references public.employees(id),
  decided_by uuid references public.employees(id),
  decided_at timestamptz,
  decline_reason text check (length(decline_reason) <= 1000),
  cancelled_by uuid references public.employees(id),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date >= start_date),
  check ((start_date = end_date and end_part = 'full')
      or (start_date < end_date and start_part in ('full', 'afternoon'))),
  check (status <> 'declined' or length(btrim(coalesce(decline_reason, ''))) > 0)
);
create index leave_requests_employee_idx on public.leave_requests (employee_id, start_date);
create index leave_requests_dates_idx on public.leave_requests (start_date, end_date) where status in ('waiting', 'approved');

create table public.sick_days (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  day date not null,
  part text not null default 'full' check (part in ('full', 'half')),
  note text check (length(note) <= 1000),
  recorded_by uuid references public.employees(id),
  created_at timestamptz not null default now(),
  unique (employee_id, day)
);

create table public.busy_weeks (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date date not null,
  label text not null check (length(btrim(label)) between 1 and 80),
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  pay_month date not null check (extract(day from pay_month) = 1),
  file_path text not null unique,
  original_filename text,
  uploaded_by uuid references public.employees(id),
  uploaded_at timestamptz not null default now(),
  sent_at timestamptz,
  first_opened_at timestamptz,
  pulled_back_at timestamptz,
  pulled_back_by uuid references public.employees(id)
);
create index payslips_employee_idx on public.payslips (employee_id, pay_month);

create table public.year_end_forms (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  tax_year text not null check (tax_year ~ '^[0-9]{4}-[0-9]{2}$'),
  form text not null default 'P60' check (form in ('P60')),
  file_path text not null unique,
  uploaded_by uuid references public.employees(id),
  uploaded_at timestamptz not null default now(),
  sent_at timestamptz,
  first_opened_at timestamptz,
  pulled_back_at timestamptz
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('company', 'personal')),
  doc_type text not null check (doc_type in ('policy', 'handbook', 'training', 'contract', 'certificate', 'fit_note', 'other')),
  title text not null check (length(btrim(title)) between 1 and 160),
  file_path text not null unique,
  owner_employee_id uuid references public.employees(id),
  visible_to text not null default 'everyone' check (visible_to in ('everyone', 'managers')),
  expires_on date,
  needs_confirming boolean not null default false,
  confirm_by date,
  uploaded_by uuid references public.employees(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  check ((scope = 'personal') = (owner_employee_id is not null)),
  check (doc_type <> 'fit_note' or (scope = 'personal' and visible_to = 'managers')),
  check (not needs_confirming or scope = 'company')
);

create table public.document_confirmations (
  document_id uuid not null references public.documents(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  confirmed_at timestamptz not null default now(),
  primary key (document_id, employee_id)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_employee_id uuid,
  actor_auth_id uuid,
  action text not null,
  table_name text,
  record_id text,
  details jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Who is signed in. Archived people count as nobody, so their open sessions
-- stop seeing anything at once.
-- ---------------------------------------------------------------------------

create function private.me() returns uuid
language sql stable security definer set search_path = '' as $$
  select e.id from public.employees e
  where e.auth_user_id = auth.uid() and e.archived_at is null
$$;

create function private.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
    where e.auth_user_id = auth.uid() and e.archived_at is null and e.is_manager)
$$;

create function private.is_payroll() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
    where e.auth_user_id = auth.uid() and e.archived_at is null and e.is_payroll)
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
    where e.auth_user_id = auth.uid() and e.archived_at is null and e.is_admin)
$$;

create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Europe/London')::date
$$;

create function private.audit(p_action text, p_table text, p_record text, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_employee_id, actor_auth_id, action, table_name, record_id, details)
  values (private.me(), auth.uid(), p_action, p_table, p_record, coalesce(p_details, '{}'::jsonb))
$$;

grant execute on function private.me(), private.is_manager(), private.is_payroll(), private.is_admin(),
  private.today() to authenticated, service_role;
revoke execute on function private.audit(text, text, text, jsonb) from public;
grant execute on function private.audit(text, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Audit and guard triggers
-- ---------------------------------------------------------------------------

-- Records which columns changed. For employee_private only the column names
-- are kept, never the address or date of birth themselves.
create function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_changed text[];
  v_id text;
begin
  v_id := coalesce(v_new, v_old) ->> case tg_table_name
    when 'employee_private' then 'employee_id'
    when 'allowances' then 'employee_id'
    else 'id' end;
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_changed
    from jsonb_object_keys(v_new) k
    where v_new -> k is distinct from v_old -> k and k not in ('updated_at');
    if v_changed is null then return new; end if;
  end if;
  perform private.audit(lower(tg_op), tg_table_name, v_id,
    case when tg_table_name = 'employee_private' or tg_op <> 'UPDATE'
      then jsonb_build_object('columns', coalesce(to_jsonb(v_changed), '[]'::jsonb))
      else jsonb_build_object('columns', to_jsonb(v_changed),
        'before', (select jsonb_object_agg(k, v_old -> k) from unnest(v_changed) k),
        'after', (select jsonb_object_agg(k, v_new -> k) from unnest(v_changed) k)) end);
  return coalesce(new, old);
end $$;

create trigger employees_audit after insert or update on public.employees
  for each row execute function private.audit_row();
create trigger employee_private_audit after insert or update or delete on public.employee_private
  for each row execute function private.audit_row();
create trigger allowances_audit after insert or update or delete on public.allowances
  for each row execute function private.audit_row();
create trigger public_holidays_audit after insert or update or delete on public.public_holidays
  for each row execute function private.audit_row();
create trigger settings_audit after update on public.settings
  for each row execute function private.audit_row();
create trigger sick_days_audit after insert or update or delete on public.sick_days
  for each row execute function private.audit_row();

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger employees_touch before update on public.employees for each row execute function private.touch_updated_at();
create trigger employee_private_touch before update on public.employee_private for each row execute function private.touch_updated_at();
create trigger allowances_touch before update on public.allowances for each row execute function private.touch_updated_at();
create trigger settings_touch before update on public.settings for each row execute function private.touch_updated_at();
create trigger public_holidays_touch before update on public.public_holidays for each row execute function private.touch_updated_at();

-- Admins edit employees directly, but the sign-in link, archiving and a
-- signed-in person's email change only through the admin-users function,
-- which keeps Supabase Auth in step. At least one active admin must remain.
-- Runs as the caller (not security definer) so current_user is the real role.
create function private.guard_employees() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    if tg_op = 'INSERT' then
      if new.auth_user_id is not null or new.password_set_at is not null or new.archived_at is not null then
        raise exception 'Add the person first, then send them a set-up link.' using errcode = '42501';
      end if;
    else
      if new.auth_user_id is distinct from old.auth_user_id
         or new.password_set_at is distinct from old.password_set_at
         or new.archived_at is distinct from old.archived_at then
        raise exception 'Use Archive or Bring back for this.' using errcode = '42501';
      end if;
      if old.auth_user_id is not null and lower(coalesce(new.email, '')) <> lower(coalesce(old.email, '')) then
        raise exception 'Change the email of someone who can sign in with Change email.' using errcode = '42501';
      end if;
    end if;
  end if;
  if tg_op = 'UPDATE' and old.is_admin and old.archived_at is null
     and (not new.is_admin or new.archived_at is not null)
     and not exists (select 1 from public.employees e
       where e.id <> new.id and e.is_admin and e.archived_at is null) then
    raise exception 'Someone else must be an admin first.' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger employees_guard before insert or update on public.employees
  for each row execute function private.guard_employees();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.settings enable row level security;
alter table public.employees enable row level security;
alter table public.employee_private enable row level security;
alter table public.allowances enable row level security;
alter table public.public_holidays enable row level security;
alter table public.leave_requests enable row level security;
alter table public.sick_days enable row level security;
alter table public.busy_weeks enable row level security;
alter table public.payslips enable row level security;
alter table public.year_end_forms enable row level security;
alter table public.documents enable row level security;
alter table public.document_confirmations enable row level security;
alter table public.audit_log enable row level security;

-- Nothing is open to signed-out visitors.
revoke all on all tables in schema public from anon;

-- settings: everyone signed in reads; admins change.
create policy settings_read on public.settings for select to authenticated using (private.me() is not null);
create policy settings_admin on public.settings for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
revoke insert, delete on public.settings from authenticated;

-- employees: names and work details for everyone signed in (team calendar);
-- only admins add or change. Nobody deletes: people are archived.
create policy employees_read on public.employees for select to authenticated using (private.me() is not null);
create policy employees_admin_insert on public.employees for insert to authenticated with check (private.is_admin());
create policy employees_admin_update on public.employees for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
revoke delete on public.employees from authenticated;

-- employee_private: admins only.
create policy employee_private_admin on public.employee_private for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- allowances: own, managers and admins read; admins change.
create policy allowances_read on public.allowances for select to authenticated
  using (employee_id = private.me() or private.is_manager() or private.is_admin());
create policy allowances_admin on public.allowances for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- public_holidays: everyone signed in reads; admins switch Closed/Open.
-- New days come from the bank-holidays function only.
create policy public_holidays_read on public.public_holidays for select to authenticated using (private.me() is not null);
create policy public_holidays_admin on public.public_holidays for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
revoke insert, delete on public.public_holidays from authenticated;

-- leave_requests: own, managers and admins read. All changes go through
-- request_leave, cancel_leave and decide_leave.
create policy leave_requests_read on public.leave_requests for select to authenticated
  using (employee_id = private.me() or private.is_manager() or private.is_admin());
revoke insert, update, delete on public.leave_requests from authenticated;

-- sick_days: managers only.
create policy sick_days_managers on public.sick_days for all to authenticated
  using (private.is_manager()) with check (private.is_manager());

-- busy_weeks: everyone signed in reads; admins change.
create policy busy_weeks_read on public.busy_weeks for select to authenticated using (private.me() is not null);
create policy busy_weeks_admin on public.busy_weeks for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- payslips and P60s: each person their own once sent and not pulled back;
-- payroll everything. Managers and admins get nothing here.
create policy payslips_own on public.payslips for select to authenticated
  using (employee_id = private.me() and sent_at is not null and pulled_back_at is null);
create policy payslips_payroll on public.payslips for all to authenticated
  using (private.is_payroll()) with check (private.is_payroll());
create policy year_end_forms_own on public.year_end_forms for select to authenticated
  using (employee_id = private.me() and sent_at is not null and pulled_back_at is null);
create policy year_end_forms_payroll on public.year_end_forms for all to authenticated
  using (private.is_payroll()) with check (private.is_payroll());

-- documents: company documents for everyone (or managers only, if marked);
-- personal documents for their owner and managers.
create policy documents_read on public.documents for select to authenticated using (
  (scope = 'company' and private.me() is not null and (visible_to = 'everyone' or private.is_manager()))
  or (scope = 'personal' and (owner_employee_id = private.me() or private.is_manager()))
);
create policy documents_own_upload on public.documents for insert to authenticated with check (
  scope = 'personal' and owner_employee_id = private.me() and uploaded_by = private.me()
  and doc_type in ('certificate', 'fit_note', 'other') and not needs_confirming
  and file_path like (private.me()::text || '/%')
);
create policy documents_managers on public.documents for all to authenticated
  using (private.is_manager()) with check (private.is_manager());

-- document_confirmations: own; managers see everyone's.
create policy document_confirmations_read on public.document_confirmations for select to authenticated
  using (employee_id = private.me() or private.is_manager());
create policy document_confirmations_own on public.document_confirmations for insert to authenticated
  with check (employee_id = private.me()
    and exists (select 1 from public.documents d where d.id = document_id and d.needs_confirming));
revoke update, delete on public.document_confirmations from authenticated;

-- audit_log: admins read; written only by the database and server functions.
create policy audit_log_admin on public.audit_log for select to authenticated using (private.is_admin());
revoke insert, update, delete on public.audit_log from authenticated;

-- ---------------------------------------------------------------------------
-- Storage: two private buckets, files under the person's id. Files open only
-- through short-lived signed links, and only for someone who can see the
-- matching table row (the subqueries below run with the caller's own RLS).
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('payslips', 'payslips', false, 10485760, array['application/pdf']),
  ('documents', 'documents', false, 26214400,
    array['application/pdf', 'image/jpeg', 'image/png', 'image/heic',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create policy payslip_files_read on storage.objects for select to authenticated using (
  bucket_id = 'payslips' and (
    private.is_payroll()
    or exists (select 1 from public.payslips p where p.file_path = name)
    or exists (select 1 from public.year_end_forms f where f.file_path = name)
  )
);
create policy payslip_files_payroll on storage.objects for insert to authenticated
  with check (bucket_id = 'payslips' and private.is_payroll());
create policy payslip_files_payroll_update on storage.objects for update to authenticated
  using (bucket_id = 'payslips' and private.is_payroll()) with check (bucket_id = 'payslips' and private.is_payroll());
create policy payslip_files_payroll_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payslips' and private.is_payroll());

create policy document_files_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (
    exists (select 1 from public.documents d where d.file_path = name)
    or (private.me() is not null and (storage.foldername(name))[1] = private.me()::text)
  )
);
create policy document_files_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'documents' and (
    private.is_manager()
    or (private.me() is not null and (storage.foldername(name))[1] = private.me()::text)
  )
);
create policy document_files_managers_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and private.is_manager());
