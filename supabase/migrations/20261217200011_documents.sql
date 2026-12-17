-- Documents (build step 7).

-- A removed (archived) document stays on record for managers; everyone else
-- stops seeing it, and so stops being able to open its file.
drop policy documents_read on public.documents;
create policy documents_read on public.documents for select to authenticated using (
  archived_at is null and (
    (scope = 'company' and private.me() is not null and (visible_to = 'everyone' or private.is_manager()))
    or (scope = 'personal' and (owner_employee_id = private.me() or private.is_manager()))
  )
);

-- Who uploaded is the signed-in person, whatever the browser sends. A
-- document can't be moved to another person, made company-wide, or pointed
-- at another file afterwards: remove it and upload it again instead.
create function private.stamp_document() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := coalesce(private.me(), new.uploaded_by);
    new.created_at := now();
    new.archived_at := null;
  elsif new.scope <> old.scope or new.owner_employee_id is distinct from old.owner_employee_id
     or new.file_path <> old.file_path or new.uploaded_by is distinct from old.uploaded_by
     or new.created_at <> old.created_at then
    raise exception 'Remove it and upload the right document instead.';
  end if;
  return new;
end $$;
revoke execute on function private.stamp_document() from public, anon, authenticated;
create trigger documents_stamp before insert or update on public.documents
  for each row execute function private.stamp_document();

-- Uploads, changes, removals and read-and-confirms go in the audit log.
create trigger documents_audit after insert or update or delete on public.documents
  for each row execute function private.audit_row();
create trigger document_confirmations_audit after insert on public.document_confirmations
  for each row execute function private.audit_row();

-- Anyone may tidy away a file in their own folder that no document uses
-- (what a failed upload leaves behind). Files in use are removed only by managers.
create function private.document_file_unattached(file_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.documents d where d.file_path = file_name)
$$;
revoke execute on function private.document_file_unattached(text) from public, anon;
grant execute on function private.document_file_unattached(text) to authenticated;

create policy document_files_own_unattached_delete on storage.objects for delete to authenticated using (
  bucket_id = 'documents' and private.me() is not null
  and (storage.foldername(name))[1] = private.me()::text
  and private.document_file_unattached(name)
);
