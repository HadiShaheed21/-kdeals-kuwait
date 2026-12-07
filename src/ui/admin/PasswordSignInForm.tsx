'use client';

import { useActionState, useState } from 'react';
import { signInAdmin, type LoginState } from '@/app/(admin-auth)/admin/login/actions';

export function PasswordSignInForm() {
  const [state, action, pending] = useActionState(signInAdmin, {} as LoginState);
  const [visible, setVisible] = useState(false);

  return <form action={action} className="mt-5 space-y-3">
    <label className="block text-sm font-bold text-slate-800">Email address
      <input name="email" type="email" autoComplete="username" required className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3" />
    </label>
    <label className="block text-sm font-bold text-slate-800">Password
      <input name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3" />
    </label>
    <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible} className="min-h-11 text-sm font-semibold text-purple-700">{visible ? 'Hide password' : 'Show password'}</button>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    <button type="submit" disabled={pending} className="min-h-11 w-full rounded-xl bg-purple-700 px-4 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Signing in…' : 'Sign in'}</button>
  </form>;
}
