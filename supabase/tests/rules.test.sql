-- Checks the database rules as each kind of person would meet them.
-- Run with scripts/test-db.sh. Any failed check stops the run.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- People: Paul (manager, payroll, admin), Mick (manager), Chris and Ryan (staff).
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'paul@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'mick@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'chris@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'ryan@example.com');
insert into public.employees (id, auth_user_id, first_name, last_name, email, employee_number, is_manager, is_payroll, is_admin) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'Paul', 'S', 'paul@example.com', '1', true, true, true),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'Mick', 'M', 'mick@example.com', '2', true, false, false),
  ('10000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000c', 'Chris', 'C', 'chris@example.com', '3', false, false, false),
  ('10000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-00000000000d', 'Ryan', 'R', 'ryan@example.com', '4', false, false, false);
insert into public.employee_private (employee_id, town, date_of_birth) values
  ('10000000-0000-0000-0000-00000000000c', 'Belfast', '1990-01-01');
insert into public.allowances (employee_id, year, allowance_days) values
  ('10000000-0000-0000-0000-00000000000a', 2030, 28), ('10000000-0000-0000-0000-00000000000b', 2030, 28),
  ('10000000-0000-0000-0000-00000000000c', 2030, 28), ('10000000-0000-0000-0000-00000000000d', 2030, 28);
-- 2030: New Year's Day (Tue) closed, 27 May (Mon) open.
insert into public.public_holidays (day, name, is_closed) values
  ('2030-01-01', 'New Year''s Day', true), ('2030-05-27', 'Spring bank holiday', false);
insert into public.sick_days (employee_id, day, part) values ('10000000-0000-0000-0000-00000000000d', '2030-02-04', 'full');

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if; end $$;

-- Runs p_sql and checks it fails with an error mentioning p_expect.
create function pg_temp.fails(p_sql text, p_expect text, what text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ilike '%' || p_expect || '%' then return; end if;
    raise exception 'FAILED: % (wrong error: %)', what, sqlerrm;
  end;
  raise exception 'FAILED: % (no error)', what;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- ---- Counting days (as Chris) ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check(public.count_leave_days('2030-01-07', '2030-01-11') = 5, 'Mon-Fri counts 5');
select pg_temp.check(public.count_leave_days('2030-01-07', '2030-01-11', 'afternoon', 'full') = 4.5, 'afternoon first day counts 0.5');
select pg_temp.check(public.count_leave_days('2030-01-07', '2030-01-11', 'afternoon', 'morning') = 4, 'half first and last days');
select pg_temp.check(public.count_leave_days('2030-01-07', '2030-01-07', 'morning') = 0.5, 'single morning counts 0.5');
select pg_temp.check(public.count_leave_days('2030-01-05', '2030-01-06') = 0, 'weekend counts 0');
select pg_temp.check(public.count_leave_days('2030-01-01', '2030-01-04') = 3, 'closed bank holiday skipped');
select pg_temp.check(public.count_leave_days('2030-05-27', '2030-05-27') = 1, 'open bank holiday can be booked');

-- ---- Requesting ----
select pg_temp.check((public.request_leave('holiday', '2030-01-07', '2030-01-11')).days = 5, 'Chris requests 5 days');
select pg_temp.fails($$select public.request_leave('holiday', '2030-01-09', '2030-01-09')$$, 'already have leave', 'overlap refused');
select pg_temp.fails($$select public.request_leave('holiday', '2030-01-12', '2030-01-13')$$, 'nothing to book', 'weekend-only refused');
select pg_temp.fails($$select public.request_leave('holiday', '2030-12-30', '2031-01-02')$$, 'two requests', 'across leave years refused');
select pg_temp.check((select days_left from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2030)) = 22,
  'balance: 28 - 1 closure - 5 waiting = 22');
select pg_temp.check((select waiting from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2030)) = 5, 'waiting = 5');
select pg_temp.check((select count(*) from public.leave_requests) = 1, 'Chris sees only his own requests');
select pg_temp.fails($$select * from public.leave_balance('10000000-0000-0000-0000-00000000000d', 2030)$$, 'own balance', 'Chris cannot see Ryan''s balance detail');
select pg_temp.check((select count(*) from public.team_balances(2030)) = 1, 'staff see only their own row in team balances');
select pg_temp.check((select count(*) from public.team_calendar('2030-01-01', '2030-02-28') where kind = 'sick') = 0, 'staff calendar has no sickness');
select pg_temp.check((select count(*) from public.sick_days) = 0, 'staff cannot read sick days');
select pg_temp.check((select count(*) from public.employee_private) = 0, 'staff cannot read addresses');
select pg_temp.check((select count(*) from public.audit_log) = 0, 'staff cannot read audit log');
select pg_temp.fails($$select public.decide_leave((select id from public.leave_requests limit 1), true)$$, 'Only managers', 'staff cannot approve');
select pg_temp.fails($$insert into public.leave_requests (employee_id, leave_type, start_date, end_date, days, status) values ('10000000-0000-0000-0000-00000000000c', 'holiday', '2030-03-04', '2030-03-04', 1, 'approved')$$,
  'permission denied', 'staff cannot write requests directly');
update public.employees set is_admin = true where first_name = 'Chris';
reset role;
select pg_temp.check((select is_admin from public.employees where first_name = 'Chris') = false, 'Chris not admin after attempt');

-- ---- Cover ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from public.cover_check('2030-01-07', '2030-01-07')) = 0, '4 staff, 2 off leaves 2 in: OK at minimum 2');
reset role;
update public.settings set min_cover = 3;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select in_count from public.cover_check('2030-01-07', '2030-01-07')) = 2, 'cover warning when under 3');
reset role;
update public.settings set min_cover = 3, cover_rule = 'stop';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.fails($$select public.request_leave('holiday', '2030-01-07', '2030-01-07')$$, 'Too few people', 'stop rule blocks request');
reset role;
update public.settings set min_cover = 2, cover_rule = 'warn';

-- ---- Deciding (as Paul) ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.fails($$select public.decide_leave((select id from public.leave_requests where employee_id = '10000000-0000-0000-0000-00000000000c'), false, ' ')$$,
  'reason', 'decline needs a reason');
select pg_temp.check((public.decide_leave((select id from public.leave_requests where employee_id = '10000000-0000-0000-0000-00000000000c'), true)).status = 'approved', 'Paul approves Chris');
select pg_temp.check((select count(*) from public.team_calendar('2030-01-01', '2030-02-28') where kind = 'sick') = 1, 'managers see sickness');
select pg_temp.check((select count(*) from public.employee_private) = 1, 'admin reads addresses');
select pg_temp.check((select count(*) from public.audit_log where action = 'leave_approved') = 1, 'approval is audited');
select public.request_leave('holiday', '2030-03-04', '2030-03-05');
select pg_temp.fails($$select public.decide_leave((select id from public.leave_requests where employee_id = '10000000-0000-0000-0000-00000000000a'), true)$$,
  'Another manager', 'manager cannot approve own request');
select pg_temp.fails($$update public.employees set auth_user_id = null where first_name = 'Ryan'$$, 'Archive or Bring back', 'admin cannot unlink sign-in directly');
select pg_temp.fails($$update public.employees set email = 'x@example.com' where first_name = 'Ryan'$$, 'Change email', 'email change of a signed-in person goes through the function');
select pg_temp.fails($$update public.employees set is_admin = false where first_name = 'Paul'$$, 'Someone else must be an admin', 'last admin stays');
update public.employees set job_title = 'Picker packer' where first_name = 'Ryan';
reset role;
select pg_temp.check((select job_title from public.employees where first_name = 'Ryan') = 'Picker packer', 'admin edits employees');

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select booked from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2030)) = 6, 'approved future days are booked (5 + closure)');
select pg_temp.fails($$select public.cancel_leave((select id from public.leave_requests limit 1))$$, 'Ask a manager', 'staff cannot cancel approved leave');
reset role;

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((public.decide_leave((select id from public.leave_requests where employee_id = '10000000-0000-0000-0000-00000000000a'), true)).status = 'approved', 'Mick approves Paul');
select pg_temp.check((select count(*) from public.employee_private) = 0, 'manager (not admin) cannot read addresses');
reset role;

-- ---- Unpaid leave never touches the allowance ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select public.request_leave('unpaid', '2030-04-01', '2030-04-02');
select pg_temp.check((select days_left from public.leave_balance('10000000-0000-0000-0000-00000000000d', 2030)) = 27, 'unpaid does not use allowance');
select pg_temp.check((public.cancel_leave((select id from public.leave_requests where leave_type = 'unpaid'))).status = 'cancelled', 'staff cancel own waiting request');
reset role;

-- ---- Taken and carry-over lapse in a past year ----
insert into public.allowances (employee_id, year, allowance_days, carried_over, carry_over_use_by)
values ('10000000-0000-0000-0000-00000000000c', 2025, 25, 5, '2025-03-31');
insert into public.leave_requests (employee_id, leave_type, start_date, end_date, days, status)
values ('10000000-0000-0000-0000-00000000000c', 'holiday', '2025-02-03', '2025-02-04', 2, 'approved'),
       ('10000000-0000-0000-0000-00000000000c', 'holiday', '2025-06-02', '2025-06-02', 1, 'approved');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select taken from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2025)) = 3, 'past approved days are taken');
select pg_temp.check((select carried_lapsed from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2025)) = 3, '3 unused carried days lapse after use-by');
select pg_temp.check((select days_left from public.leave_balance('10000000-0000-0000-0000-00000000000c', 2025)) = 24, '25 + 5 - 3 lapsed - 3 taken = 24');
reset role;

-- ---- Payslips and files ----
insert into public.payslips (employee_id, pay_month, file_path, sent_at) values
  ('10000000-0000-0000-0000-00000000000c', '2030-01-01', '10000000-0000-0000-0000-00000000000c/2030-01.pdf', now()),
  ('10000000-0000-0000-0000-00000000000d', '2030-01-01', '10000000-0000-0000-0000-00000000000d/2030-01.pdf', now()),
  ('10000000-0000-0000-0000-00000000000c', '2030-02-01', '10000000-0000-0000-0000-00000000000c/2030-02.pdf', null);
insert into storage.objects (bucket_id, name) values
  ('payslips', '10000000-0000-0000-0000-00000000000c/2030-01.pdf'),
  ('payslips', '10000000-0000-0000-0000-00000000000d/2030-01.pdf');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select count(*) from public.payslips) = 1, 'Chris sees only his own sent payslip');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'payslips') = 0, 'payslip files only open through the logged server function');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) from public.payslips) = 0, 'managers never see payslips');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'payslips') = 0, 'managers never open payslip files');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check((select count(*) from public.payslips) = 3, 'payroll sees all payslips');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'payslips') = 0, 'payroll opens files only through the server function too');
insert into storage.objects (bucket_id, name) values ('payslips', '10000000-0000-0000-0000-00000000000b/unsent.pdf');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'payslips') = 1, 'payroll sees only a file not yet sent');
delete from storage.objects where bucket_id = 'payslips' and name = '10000000-0000-0000-0000-00000000000b/unsent.pdf';
reset role;
select pg_temp.check(not exists (select 1 from storage.objects where name = '10000000-0000-0000-0000-00000000000b/unsent.pdf'), 'payroll can tidy away a file not yet sent');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
delete from storage.objects where bucket_id = 'payslips';
reset role;
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'payslips') = 2, 'a sent payslip file cannot be deleted from storage');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.payslips (employee_id, pay_month, file_path, sent_at, uploaded_by)
  values ('10000000-0000-0000-0000-00000000000b', '2030-03-01', 'mick-2030-03.pdf', now(), '10000000-0000-0000-0000-00000000000c');
select pg_temp.check((select uploaded_by from public.payslips where file_path = 'mick-2030-03.pdf') = '10000000-0000-0000-0000-00000000000a', 'uploader is the signed-in person');
select pg_temp.fails($$insert into public.payslips (employee_id, pay_month, file_path, sent_at) values ('10000000-0000-0000-0000-00000000000b', '2030-03-01', 'mick-2030-03b.pdf', now())$$,
  'duplicate', 'one live payslip per person per month');
update public.payslips set pulled_back_at = now() where file_path = 'mick-2030-03.pdf';
select pg_temp.check((select pulled_back_by from public.payslips where file_path = 'mick-2030-03.pdf') = '10000000-0000-0000-0000-00000000000a', 'pull back records who');
insert into public.payslips (employee_id, pay_month, file_path, sent_at) values ('10000000-0000-0000-0000-00000000000b', '2030-03-01', 'mick-2030-03c.pdf', now());
select pg_temp.fails($$update public.payslips set pulled_back_at = null where file_path = 'mick-2030-03.pdf'$$, 'stays pulled back', 'a pulled-back payslip stays pulled back');
select pg_temp.fails($$update public.payslips set employee_id = '10000000-0000-0000-0000-00000000000c' where file_path = 'mick-2030-03c.pdf'$$, 'Pull it back', 'a sent payslip cannot be moved to someone else');
select pg_temp.fails($$delete from public.payslips where file_path = 'mick-2030-03c.pdf'$$, 'permission denied', 'sent payslips are never deleted');
select pg_temp.check(exists (select 1 from public.audit_log where table_name = 'payslips' and action = 'insert'), 'sending is in the audit log');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select string_agg(file_path, ',') from public.payslips) = 'mick-2030-03c.pdf', 'a manager sees only their own live payslip, not the pulled-back one or anyone else''s');
reset role;

-- ---- Documents: a fit note is for its owner and managers only ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.documents (scope, doc_type, title, file_path, owner_employee_id, visible_to, uploaded_by)
values ('personal', 'fit_note', 'Fit note', '10000000-0000-0000-0000-00000000000c/fit.pdf', '10000000-0000-0000-0000-00000000000c', 'managers', '10000000-0000-0000-0000-00000000000c');
select pg_temp.check((select count(*) from public.documents) = 1, 'Chris sees his own fit note');
select pg_temp.fails($$insert into public.documents (scope, doc_type, title, file_path, owner_employee_id, uploaded_by) values ('personal', 'contract', 'x', '10000000-0000-0000-0000-00000000000d/x.pdf', '10000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-00000000000c')$$,
  'row-level security', 'staff cannot file documents for someone else');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from public.documents) = 0, 'Ryan cannot see Chris''s fit note');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) from public.documents) = 1, 'managers see staff documents');
select pg_temp.check((select count(*) from public.team_balances(2030)) = 4, 'managers see everyone in team balances');
reset role;

-- ---- Documents: company documents, read and confirm, removal ----
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.documents (scope, doc_type, title, file_path, owner_employee_id, uploaded_by)
values ('personal', 'certificate', 'Forklift licence', '10000000-0000-0000-0000-00000000000c/cert.pdf', '10000000-0000-0000-0000-00000000000c', '10000000-0000-0000-0000-00000000000d');
select pg_temp.check((select uploaded_by from public.documents where title = 'Forklift licence') = '10000000-0000-0000-0000-00000000000c', 'the uploader is the signed-in person');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
insert into public.documents (scope, doc_type, title, file_path, needs_confirming, confirm_by) values
  ('company', 'handbook', 'Staff handbook', 'company/handbook.pdf', true, '2030-01-29');
insert into public.documents (scope, doc_type, title, file_path, visible_to) values
  ('company', 'policy', 'Managers guide', 'company/managers.pdf', 'managers');
insert into public.documents (scope, doc_type, title, file_path, archived_at) values
  ('company', 'policy', 'Old policy', 'company/old.pdf', null);
update public.documents set archived_at = now() where title = 'Old policy';
select pg_temp.fails($$update public.documents set owner_employee_id = '10000000-0000-0000-0000-00000000000d' where title = 'Forklift licence'$$,
  'Remove it and upload', 'a document cannot be moved to someone else');
reset role;
insert into storage.objects (bucket_id, name) values
  ('documents', 'company/handbook.pdf'), ('documents', 'company/managers.pdf'), ('documents', 'company/old.pdf'),
  ('documents', '10000000-0000-0000-0000-00000000000c/cert.pdf'), ('documents', '10000000-0000-0000-0000-00000000000c/left-over.pdf');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select string_agg(title, ',' order by title) from public.documents where scope = 'company') = 'Staff handbook',
  'staff see company documents for everyone, not managers-only or removed ones');
select pg_temp.check((select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'documents' and name like 'company/%') = 'company/handbook.pdf',
  'staff open only the company files they can see');
insert into public.document_confirmations (document_id, employee_id)
  select id, '10000000-0000-0000-0000-00000000000c' from public.documents where title = 'Staff handbook';
select pg_temp.fails($$insert into public.document_confirmations (document_id, employee_id) select id, '10000000-0000-0000-0000-00000000000d' from public.documents where title = 'Staff handbook'$$,
  'row-level security', 'nobody confirms for someone else');
select pg_temp.fails($$insert into public.document_confirmations (document_id, employee_id) select id, '10000000-0000-0000-0000-00000000000c' from public.documents where title = 'Fit note'$$,
  'row-level security', 'only documents that ask for it are confirmed');
delete from storage.objects where bucket_id = 'documents';
reset role;
select pg_temp.check((select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'documents' and name like '10000000-0000-0000-0000-00000000000c/%')
  = '10000000-0000-0000-0000-00000000000c/cert.pdf', 'staff tidy away only their own unused files, never a filed document');
select pg_temp.check(exists (select 1 from public.audit_log where table_name = 'document_confirmations'), 'read-and-confirm is in the audit log');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from public.document_confirmations) = 0, 'staff see only their own confirmations');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) from public.document_confirmations) = 1, 'managers see who has confirmed');
select pg_temp.check((select count(*) from public.documents where scope = 'company') = 3, 'managers see removed and managers-only documents too');
reset role;

-- ---- Archived people see nothing at once ----
update public.employees set archived_at = now() where first_name = 'Ryan';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from public.employees) = 0, 'archived person reads no employees');
select pg_temp.check((select count(*) from public.payslips) = 0, 'archived person reads no payslips');
select pg_temp.fails($$select public.request_leave('holiday', '2030-06-03', '2030-06-03')$$, 'Sign in again', 'archived person cannot request');
reset role;

-- ---- Signed-out visitors get nothing ----
set role anon;
select pg_temp.fails($$select count(*) from public.employees$$, 'permission denied', 'anon cannot read employees');
select pg_temp.fails($$select public.team_balances(2030)$$, 'permission denied', 'anon cannot call functions');
reset role;

-- ---- No email ----
select pg_temp.check(to_regclass('private.email_outbox') is null, 'no email queue');
select pg_temp.check(not exists (select 1 from pg_trigger where tgname = 'leave_requests_emails'), 'no leave email trigger');

select 'All database rule checks passed' as result;
