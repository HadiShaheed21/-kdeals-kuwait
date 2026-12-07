// Interactive, operator-initiated staging credential update. Never run in CI.
import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

nextEnv.loadEnvConfig(process.cwd());
const stagingUrl = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
const ownerId = process.argv[2];
if (!process.stdin.isTTY || process.argv[3] !== '--confirm-staging-owner-password-reset' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ownerId || '') ||
    process.env.NEXT_PUBLIC_SUPABASE_URL !== stagingUrl || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Requires an interactive terminal, staging URL, server credential, owner UUID and explicit confirmation flag.');
  process.exit(1);
}

const supabase = createClient(stagingUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data: owner, error: ownerError } = await supabase.from('admin_users').select('role,active').eq('user_id', ownerId).maybeSingle();
if (ownerError || owner?.role !== 'owner' || owner.active !== true) {
  console.error('The supplied user is not an active staging owner, or the server credential is invalid.');
  process.exit(1);
}
const output = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
const reader = createInterface({ input: process.stdin, output, terminal: true });
const readSecret = (prompt) => new Promise((resolve) => {
  process.stdout.write(prompt);
  reader.question('', (answer) => { process.stdout.write('\n'); resolve(answer); });
});
const password = await readSecret('New password (hidden, at least 12 characters): ');
const confirmation = await readSecret('Confirm password (hidden): ');
reader.close();
if (password.length < 12 || password !== confirmation) {
  console.error('Passwords did not match or were shorter than 12 characters. No change made.');
  process.exit(1);
}
const { error } = await supabase.auth.admin.updateUserById(ownerId, { password });
if (error) {
  console.error('Staging password update failed. Check the server credential and Auth settings.');
  process.exit(1);
}
console.log('Staging owner password updated. Sign in using the staging HTTPS page.');
