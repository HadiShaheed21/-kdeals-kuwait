-- Stage 6: allow the audit event emitted by finalize_staged_cms_import.
-- Review the deployed constraint before applying; existing event types are preserved.
alter table public.import_batch_events
  drop constraint if exists import_batch_events_event_type_check;

alter table public.import_batch_events
  add constraint import_batch_events_event_type_check
  check (event_type in ('preflight', 'reserved', 'media_planned', 'media_verified', 'apply_started', 'apply_failed', 'reconciled', 'rollback_requested', 'completed')) not valid;
