'use client';

import { useActionState, useEffect, useRef } from 'react';
import { requestAdminMagicLink, type MagicLinkRequestState } from '@/app/(admin-auth)/admin/login/actions';

const initialState: MagicLinkRequestState = {};

export function MagicLinkForm() {
  const [state, action, pending] = useActionState(requestAdminMagicLink, initialState);
  const submitting = useRef(false);
  useEffect(() => { if (!pending) submitting.current = false; }, [pending]);
  return <form action={action} onSubmit={(event) => { if (submitting.current) event.preventDefault(); else submitting.current = true; }} className="mt-5 space-y-3"><label className="block text-sm font-bold text-slate-800">Email address<input name="email" type="email" autoComplete="email" required className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3" /></label>{state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}{state.message && <p role="status" className="text-sm text-green-700">{state.message}</p>}<button type="submit" disabled={pending} className="min-h-11 w-full rounded-xl bg-purple-700 px-4 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Requesting link…' : 'Send secure sign-in link'}</button></form>;
}
