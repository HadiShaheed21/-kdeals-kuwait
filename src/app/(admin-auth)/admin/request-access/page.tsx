import { MagicLinkForm } from '@/ui/admin/MagicLinkForm';
import { Suspense } from 'react';
import { PasswordSignInForm } from '@/ui/admin/PasswordSignInForm';

async function AccessError({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const messages: Record<string, string> = {
    'expired-link': 'The sign-in link could not be verified. Request a new link and open it in the same browser where you requested it.',
    'invalid-link': 'This sign-in link is invalid or incomplete. Request a new link and open it in the same browser.',
    'configuration-error': 'Admin sign-in is not configured for this site. Contact the site administrator.',
  };
  const message = error && Object.hasOwn(messages, error) ? messages[error] : undefined;
  return message ? <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{message}</p> : null;
}

export default function AdminRequestAccessPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const staging = process.env.KDEALS_ADMIN_REMOTE_WRITES === 'staging' && process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4"><section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/70 sm:p-8"><p className="text-xs font-extrabold uppercase tracking-[0.18em] text-orange-600">K DEALS</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950">Admin access</h1><p className="mt-2 text-sm leading-6 text-slate-600">{staging ? 'Sign in with an approved administrator account.' : 'Enter your approved administrator email. If eligible, you will receive a one-time secure sign-in link.'}</p><Suspense fallback={null}><AccessError searchParams={searchParams} /></Suspense>{staging ? <><PasswordSignInForm /><details className="mt-5"><summary className="cursor-pointer text-sm font-semibold text-purple-700">Use a secure sign-in link</summary><MagicLinkForm /></details></> : <MagicLinkForm />}<p className="mt-4 text-xs leading-5 text-slate-500">Access is granted only after Supabase verifies an active administrator role.</p></section></main>;
}
