'use client';

import { useActionState } from 'react';
import { initializeCleanCms } from '../cms-actions';

export default function InitializeForm() {
  const [state, action, pending] = useActionState(initializeCleanCms, {});
  return <form action={action} className="mt-6 space-y-4"><label className="block font-medium">Type INITIALIZE to confirm<input name="confirmation" required autoComplete="off" className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label><button disabled={pending} className="rounded-lg bg-purple-700 px-4 py-3 font-bold text-white disabled:opacity-50">{pending ? 'Initializing…' : 'Initialize missing settings'}</button>{state.error && <p role="alert" className="text-red-700">{state.error}</p>}{state.message && <p role="status" className="text-green-700">{state.message}</p>}</form>;
}
