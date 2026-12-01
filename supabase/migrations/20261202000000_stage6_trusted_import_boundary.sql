-- REVIEW ONLY. Apply only after staging verification and a separate approval.
-- Preserve all existing rows; completed import media becomes immutable to
-- authenticated Storage clients, including owners.

revoke insert, update, delete, truncate, references, trigger on public.import_batches, public.import_batch_media, public.import_batch_payloads, public.import_batch_events from public, anon, authenticated;
-- Table-level revocation does not remove separately granted column privileges.
do $$
declare col record; role_name text; target_table text; privilege_name text;
begin
  for col in select c.table_name, c.column_name from information_schema.columns c
    where c.table_schema = 'public' and c.table_name in ('import_batches','import_batch_media','import_batch_payloads','import_batch_events')
  loop
    execute format('revoke insert (%1$I), update (%1$I), references (%1$I) on table public.%2$I from public, anon, authenticated', col.column_name, col.table_name);
  end loop;
  foreach role_name in array array['anon','authenticated'] loop
    if pg_has_role(role_name, 'service_role', 'MEMBER') then
      raise exception '% inherits the trusted service role', role_name;
    end if;
    foreach target_table in array array['import_batches','import_batch_media','import_batch_payloads','import_batch_events'] loop
      foreach privilege_name in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
        if has_table_privilege(role_name, format('public.%I', target_table), privilege_name) then
          raise exception '% retains % on %', role_name, privilege_name, target_table;
        end if;
      end loop;
      for col in select c.column_name from information_schema.columns c where c.table_schema='public' and c.table_name=target_table loop
        if has_column_privilege(role_name, format('public.%I', target_table), col.column_name, 'INSERT, UPDATE, REFERENCES') then
          raise exception '% retains column write access on %', role_name, target_table;
        end if;
      end loop;
    end loop;
  end loop;
end $$;
grant select, insert, update on public.import_batches, public.import_batch_media, public.import_batch_payloads, public.import_batch_events to service_role;
revoke execute on function public.reserve_cms_import_batch(text,text,text,jsonb), public.stage_cms_import_payload(uuid,jsonb,text), public.apply_staged_cms_import(uuid), public.finalize_staged_cms_import(uuid) from public, anon, authenticated;
do $$
declare role_name text; signature text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    foreach signature in array array['public.reserve_cms_import_batch(text,text,text,jsonb)', 'public.stage_cms_import_payload(uuid,jsonb,text)', 'public.apply_staged_cms_import(uuid)', 'public.finalize_staged_cms_import(uuid)'] loop
      if has_function_privilege(role_name, signature, 'EXECUTE') then raise exception '% retains execution on %', role_name, signature; end if;
    end loop;
  end loop;
end $$;

-- The application checks this marker before performing any trusted write.
create or replace function public.trusted_import_boundary_version()
returns integer language sql immutable set search_path = pg_catalog as $$ select 1 $$;
revoke all on function public.trusted_import_boundary_version() from public, anon, authenticated;
grant execute on function public.trusted_import_boundary_version() to service_role;

-- The server verifies the signed-in owner before invoking these service-role-
-- only wrappers. The database independently rechecks the owner's active role.
create or replace function public.trusted_import_owner(p_owner uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  if not exists (select 1 from public.admin_users where user_id = p_owner and active and role = 'owner') then
    raise exception 'active owner required' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', p_owner::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', p_owner::text, 'role', 'authenticated')::text, true);
end;
$$;
revoke all on function public.trusted_import_owner(uuid) from public, anon, authenticated, service_role;

create or replace function public.trusted_reserve_cms_import(p_owner uuid, p_source_name text, p_fingerprint text, p_manifest text, p_ack jsonb)
returns public.import_batches language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.trusted_import_owner(p_owner);
  return public.reserve_cms_import_batch(p_source_name, p_fingerprint, p_manifest, p_ack);
end;
$$;

create or replace function public.trusted_stage_cms_import(p_owner uuid, p_batch uuid, p_payload jsonb, p_sha256 text)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.trusted_import_owner(p_owner);
  perform public.stage_cms_import_payload(p_batch, p_payload, p_sha256);
end;
$$;

create or replace function public.trusted_apply_cms_import(p_owner uuid, p_batch uuid, p_payload_sha256 text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare stored_hash text; batch_owner uuid;
begin
  perform public.trusted_import_owner(p_owner);
  select b.owner_user_id, p.payload_sha256 into batch_owner, stored_hash
    from public.import_batches b join public.import_batch_payloads p on p.batch_id = b.id
    where b.id = p_batch for update of b, p;
  if batch_owner is distinct from p_owner or stored_hash is distinct from p_payload_sha256 or p_payload_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'batch ownership or verified payload checksum mismatch' using errcode = '42501';
  end if;
  return public.apply_staged_cms_import(p_batch);
end;
$$;

create or replace function public.trusted_finalize_cms_import(p_owner uuid, p_batch uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.trusted_import_owner(p_owner);
  return public.finalize_staged_cms_import(p_batch);
end;
$$;

revoke all on function public.trusted_reserve_cms_import(uuid,text,text,text,jsonb), public.trusted_stage_cms_import(uuid,uuid,jsonb,text), public.trusted_apply_cms_import(uuid,uuid,text), public.trusted_finalize_cms_import(uuid,uuid) from public, anon, authenticated;
grant execute on function public.trusted_reserve_cms_import(uuid,text,text,text,jsonb), public.trusted_stage_cms_import(uuid,uuid,jsonb,text), public.trusted_apply_cms_import(uuid,uuid,text), public.trusted_finalize_cms_import(uuid,uuid) to service_role;

-- An object becomes client-immutable as soon as its trusted plan is recorded,
-- before upload and verification. Ordinary objects not in any plan are not
-- affected. A service-role operator remains a trusted administrative actor.
create or replace function public.import_storage_object_locked(p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.import_batch_media m where m.storage_bucket = p_bucket and m.storage_path = p_path);
$$;
revoke all on function public.import_storage_object_locked(text,text) from public, anon;
grant execute on function public.import_storage_object_locked(text,text) to authenticated;

create policy import_object_no_client_replace on storage.objects as restrictive for update to authenticated
  using (not public.import_storage_object_locked(bucket_id, name))
  with check (not public.import_storage_object_locked(bucket_id, name));
create policy import_object_no_client_delete on storage.objects as restrictive for delete to authenticated
  using (not public.import_storage_object_locked(bucket_id, name));
