-- Payslips and P60s (build step 6).
--
-- Files open only through the payslip-file server function, which checks
-- who is asking (the person once sent, or payroll), logs every view and
-- download, and hands back a link that expires within a minute. So no one
-- reads payslip files from storage directly, payroll included.
drop policy if exists payslip_files_read on storage.objects;

-- Payroll may see, replace or remove only a file that isn't attached to a
-- payslip or P60 yet: what a failed upload leaves behind. Once a file is
-- sent it can't be read, swapped or deleted from storage, only pulled back.
create function private.payslip_file_unattached(file_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.payslips p where p.file_path = file_name)
     and not exists (select 1 from public.year_end_forms f where f.file_path = file_name)
$$;
revoke execute on function private.payslip_file_unattached(text) from public, anon;
grant execute on function private.payslip_file_unattached(text) to authenticated;

create policy payslip_files_unsent_read on storage.objects for select to authenticated
  using (bucket_id = 'payslips' and private.is_payroll() and private.payslip_file_unattached(name));
drop policy payslip_files_payroll_update on storage.objects;
create policy payslip_files_payroll_update on storage.objects for update to authenticated
  using (bucket_id = 'payslips' and private.is_payroll() and private.payslip_file_unattached(name))
  with check (bucket_id = 'payslips' and private.is_payroll() and private.payslip_file_unattached(name));
drop policy payslip_files_payroll_delete on storage.objects;
create policy payslip_files_payroll_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payslips' and private.is_payroll() and private.payslip_file_unattached(name));

-- P60s get the same record of who pulled one back as payslips.
alter table public.year_end_forms
  add column original_filename text,
  add column pulled_back_by uuid references public.employees(id);

-- One live payslip per person per month, and one P60 per person per tax year.
-- A pulled-back one doesn't count, so the right file can be sent after it.
create unique index payslips_one_live on public.payslips (employee_id, pay_month) where pulled_back_at is null;
create unique index year_end_forms_one_live on public.year_end_forms (employee_id, tax_year, form) where pulled_back_at is null;

-- Who uploaded or pulled back is taken from the signed-in person, not from
-- what the browser sends.
create function private.stamp_payslip() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := coalesce(private.me(), new.uploaded_by);
    new.uploaded_at := now();
    new.pulled_back_at := null;
    new.pulled_back_by := null;
    new.first_opened_at := null;
  else
    if new.employee_id <> old.employee_id or new.file_path <> old.file_path or new.uploaded_by is distinct from old.uploaded_by then
      raise exception 'Pull it back and send the right file instead.';
    end if;
    if old.pulled_back_at is not null and new.pulled_back_at is null then
      raise exception 'A pulled-back file stays pulled back. Send it again instead.';
    end if;
    if new.pulled_back_at is not null and old.pulled_back_at is null then
      new.pulled_back_at := now();
      new.pulled_back_by := coalesce(private.me(), new.pulled_back_by);
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.stamp_payslip() from public, anon, authenticated;

create trigger payslips_stamp before insert or update on public.payslips
  for each row execute function private.stamp_payslip();
create trigger year_end_forms_stamp before insert or update on public.year_end_forms
  for each row execute function private.stamp_payslip();

-- Sending and pulling back go in the audit log (no pay figures are stored anywhere).
create trigger payslips_audit after insert or update or delete on public.payslips
  for each row execute function private.audit_row();
create trigger year_end_forms_audit after insert or update or delete on public.year_end_forms
  for each row execute function private.audit_row();

-- Nobody deletes a sent payslip: it is pulled back instead, so the record stays.
revoke delete on public.payslips, public.year_end_forms from authenticated;
