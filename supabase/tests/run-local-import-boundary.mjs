// Isolated local SQL harness. Never points at a Supabase project.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = process.env.KDEALS_TEST_PG_BIN || '/opt/homebrew/opt/postgresql@18/bin';
const dir = mkdtempSync(join(tmpdir(), 'kdeals-boundary-test-'));
chmodSync(dir, 0o700);
mkdirSync(join(dir, 'socket'), { mode: 0o700 });
const env = { ...process.env, PGHOST: join(dir, 'socket'), PGPORT: '45483', PGDATABASE: 'postgres' };
const run = (program, args, options = {}) => execFileSync(join(bin, program), args, { env, stdio: 'pipe', ...options });
let running = false;
try {
  run('initdb', ['-D', join(dir, 'db'), '--auth-local=trust', '--auth-host=reject', '--no-instructions']);
  run('pg_ctl', ['-D', join(dir, 'db'), '-l', join(dir, 'log'), '-o', `-c listen_addresses='' -c unix_socket_directories=${join(dir, 'socket')} -p 45483`, '-w', 'start']);
  running = true;
  const bootstrap = `create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated,service_role;
    create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text); alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated; grant select,insert,update,delete on storage.objects to authenticated;
    create function storage.extension(text) returns text language sql immutable as $$ select split_part($1,'.',array_length(string_to_array($1,'.'),1)) $$;
    grant execute on function storage.extension(text) to authenticated;`;
  run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-c', bootstrap]);
  for (const migration of [
    '20261119000000_stage5_foundation.sql', '20261119000001_stage5_storage.sql',
    '20261119000002_stage5_cms_security_hardening.sql', '20261120000000_stage6_import_executor_foundation.sql',
    '20261120000001_stage6_atomic_cms_apply.sql', '20261201000000_stage6_allow_completed_import_event.sql',
    '20261202000000_stage6_trusted_import_boundary.sql',
  ]) run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', join('supabase/migrations', migration)]);
  run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', 'supabase/tests/stage6_trusted_boundary.local.sql']);
  console.log('PASS: isolated SQL authorization, object locking, apply and retry assertions rolled back.');
} catch (error) {
  console.error('FAIL: isolated SQL test:', error.stderr?.toString() || error.message);
  process.exitCode = 1;
} finally {
  if (running) run('pg_ctl', ['-D', join(dir, 'db'), '-m', 'fast', '-w', 'stop']);
}
