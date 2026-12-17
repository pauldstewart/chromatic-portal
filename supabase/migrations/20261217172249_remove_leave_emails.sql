-- The portal doesn't send email (Paul, 17 Dec 2026). Requests and decisions
-- show in the portal instead: the Approvals count for managers, Home and My
-- leave for the person. Removes the email queue added by leave_emails.
drop trigger if exists leave_requests_emails on public.leave_requests;
drop function if exists public.claim_emails(int);
drop function if exists public.finish_email(uuid, text);
drop function if exists private.queue_leave_emails();
drop function if exists private.email_days(public.leave_requests);
drop function if exists private.email_dates(date, date);
drop table if exists private.email_outbox;
