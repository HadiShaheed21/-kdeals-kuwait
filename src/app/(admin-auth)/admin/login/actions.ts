
'use server';

import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';

import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { getRecoveryAuthorization } from '@/lib/supabase/recovery-auth';

import {
  RECOVERY_COOKIE,
  recoveryCookieOptions,
} from '@/lib/supabase/recovery';

import {
  createClient,
  SupabaseConfigurationError,
} from '@/lib/supabase/server';

// --------------------------------------------------
// Types
// --------------------------------------------------

export interface LoginState {
  error?: string;
}

export interface RecoveryRequestState {
  error?: string;
  message?: string;
}

export interface MagicLinkRequestState {
  error?: string;
  message?: string;
}

export interface ResetPasswordState {
  error?: string;
}

// --------------------------------------------------
// Helpers
// --------------------------------------------------

function safeAdminDestination(
  value: FormDataEntryValue | null
): string {
  if (typeof value !== 'string') {
    return '/admin';
  }

  if (
    value.startsWith('/admin') &&
    !value.startsWith('//') &&
    !value.includes('\\')
  ) {
    return value;
  }

  return '/admin';
}

function isValidEmail(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 3 &&
    value.trim().length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  );
}

// --------------------------------------------------
// Supabase callback URL
// --------------------------------------------------

function callbackRedirectUrl(
  destination: '/admin' | '/admin/reset-password'
): string | null {
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  // Vercel's deployment hostname is trusted platform configuration, not a
  // request header. Restrict fallback to Preview and an actual Vercel host.
  const previewHost = process.env.VERCEL_ENV === 'preview' ? process.env.VERCEL_URL?.trim() : undefined;
  const previewUrl = previewHost && /^[a-z0-9-]+\.vercel\.app$/i.test(previewHost)
    ? `https://${previewHost}`
    : undefined;
  const appUrl = configuredUrl || previewUrl;

  if (!appUrl) {
    return null;
  }

  try {
    const base = new URL(appUrl);

    const isLocal =
      base.hostname === 'localhost' ||
      base.hostname === '127.0.0.1';

    if (
      base.protocol !== 'https:' &&
      !(
        process.env.NODE_ENV !== 'production' &&
        isLocal &&
        base.protocol === 'http:'
      )
    ) {
      return null;
    }

    const url = new URL('/auth/callback', base);

    url.searchParams.set('next', destination);

    return url.toString();
  } catch {
    return null;
  }
}

function recoveryRedirectUrl(): string | null {
  return callbackRedirectUrl('/admin/reset-password');
}

function adminMagicLinkRedirectUrl(): string | null {
  return callbackRedirectUrl('/admin');
}

// --------------------------------------------------
// Legacy password login
// --------------------------------------------------

export async function signInAdmin(
  _previousState: LoginState,
  formData: FormData
): Promise<LoginState> {
  // Password sign-in is deliberately available only on the explicitly
  // configured staging project. The magic-link flow remains unchanged.
  if (process.env.KDEALS_ADMIN_REMOTE_WRITES !== 'staging' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co') {
    return { error: 'Password sign-in is unavailable.' };
  }
  try {
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL || '');
    const origin = (await headers()).get('origin');
    if (site.protocol !== 'https:' || !origin || new URL(origin).origin !== site.origin) {
      return { error: 'Admin sign-in is not configured for this site address.' };
    }
  } catch {
    return { error: 'Admin sign-in is not configured for this site address.' };
  }
  const email = formData.get('email');
  const password = formData.get('password');

  if (
    !isValidEmail(email) ||
    typeof password !== 'string' ||
    !password
  ) {
    return {
      error: 'Enter your email address and password.',
    };
  }

  try {
    const supabase = await createClient();

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return {
        error: error.status === 429 ? 'Too many sign-in attempts. Please try again later.' : 'Sign-in failed. Check your credentials.',
      };
    }

    const authorization = await getAdminAuthorization();

    if (authorization.status !== 'authorized') {
      await supabase.auth.signOut();

      return {
        error:
          'This account is not authorized to access the admin dashboard.',
      };
    }
  } catch (error) {
    if (error instanceof SupabaseConfigurationError) {
      return {
        error: 'Admin authentication is not configured.',
      };
    }

    return {
      error: 'Sign-in is temporarily unavailable.',
    };
  }

  redirect(safeAdminDestination(formData.get('next')));
}

// --------------------------------------------------
// Sign out
// --------------------------------------------------

export async function signOutAdmin(): Promise<void> {
  try {
    const supabase = await createClient();

    await supabase.auth.signOut();
  } finally {
    redirect('/admin/request-access');
  }
}

// --------------------------------------------------
// Passwordless admin login
// Includes development-only error logging
// --------------------------------------------------

export async function requestAdminMagicLink(
  _previousState: MagicLinkRequestState,
  formData: FormData
): Promise<MagicLinkRequestState> {
  const email = formData.get('email');
  let redirectTo = adminMagicLinkRedirectUrl();
  const genericMessage = 'If this address is eligible, a sign-in link has been requested. Check your inbox and spam folder, and open the link in this browser.';

  if (!isValidEmail(email)) return { error: 'Enter a valid email address.' };
  const origin = (await headers()).get('origin');
  // Preview deployments have both a deployment hostname and a branch alias.
  // Accept the request origin only when it exactly matches a Vercel-provided
  // hostname; never construct an authentication callback from arbitrary input.
  if (origin && process.env.VERCEL_ENV === 'preview') {
    const trustedHosts = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL];
    for (const value of trustedHosts) {
      const host = value?.trim();
      if (!host || !/^[a-z0-9-]+\.vercel\.app$/i.test(host)) continue;
      if (origin === `https://${host}`) {
        const callback = new URL('/auth/callback', origin);
        callback.searchParams.set('next', '/admin');
        redirectTo = callback.toString();
        break;
      }
    }
  }
  // Both K DEALS production hosts are explicitly configured in Supabase Auth.
  // Only accept them when the configured site URL is itself one of those hosts.
  if (origin && process.env.NODE_ENV === 'production' && process.env.VERCEL_ENV !== 'preview' && redirectTo) {
    const productionOrigins = new Set(['https://www.kdealskuwait.com', 'https://kdealskuwait.com']);
    if (productionOrigins.has(origin) && productionOrigins.has(new URL(redirectTo).origin)) {
      const callback = new URL('/auth/callback', origin);
      callback.searchParams.set('next', '/admin');
      redirectTo = callback.toString();
    }
  }
  if (!redirectTo) return { error: 'Admin sign-in needs a valid HTTPS site URL in this deployment. Contact the site administrator.' };
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(redirectTo).origin) return { error: 'Admin sign-in is not configured for this site address. Contact the site administrator.' };
    } catch {
      return { error: 'Admin sign-in is not configured for this site address. Contact the site administrator.' };
    }
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
    });
    if (error?.code === 'over_email_send_rate_limit') return { error: 'The email service is rate-limited. Contact the administrator to check email delivery settings.' };
    if (error?.status === 429 || error?.code === 'over_request_rate_limit') return { error: 'Too many sign-in requests. Please wait before trying again.' };
    if (error?.code === 'email_provider_disabled') return { error: 'Email sign-in is not configured. Contact the site administrator.' };
    if (error && (!error.status || error.status >= 500)) return { error: 'Unable to request a sign-in link right now. Please try again later.' };
    // Other responses may depend on whether an account exists. Do not reveal that.
    return { message: genericMessage };
  } catch {
    return { error: 'Unable to request a sign-in link right now. Please try again later.' };
  }
}

// --------------------------------------------------
// Request password recovery
// --------------------------------------------------

export async function requestPasswordRecovery(
  _previousState: RecoveryRequestState,
  formData: FormData
): Promise<RecoveryRequestState> {
  const email = formData.get('email');

  if (!isValidEmail(email)) {
    return {
      error: 'Enter a valid email address.',
    };
  }

  const redirectTo = recoveryRedirectUrl();

  if (!redirectTo) {
    return {
      error: 'Password recovery is not configured.',
    };
  }

  try {
    const supabase = await createClient();

    const { error } =
      await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo,
      });

    if (error) {
      return {
        error: 'Unable to send a recovery email right now.',
      };
    }

    return {
      message:
        'If this address belongs to an eligible administrator, a recovery link has been sent.',
    };
  } catch (error) {
    if (error instanceof SupabaseConfigurationError) {
      return {
        error: 'Password recovery is not configured.',
      };
    }

    return {
      error: 'Unable to send a recovery email right now.',
    };
  }
}

// --------------------------------------------------
// Reset administrator password
// --------------------------------------------------

export async function resetAdminPassword(
  _previousState: ResetPasswordState,
  formData: FormData
): Promise<ResetPasswordState> {
  const password = formData.get('password');
  const confirmPassword = formData.get('confirmPassword');

  if (
    typeof password !== 'string' ||
    password.length < 12
  ) {
    return {
      error: 'Use a password with at least 12 characters.',
    };
  }

  if (password !== confirmPassword) {
    return {
      error: 'The passwords do not match.',
    };
  }

  const authorization =
    await getRecoveryAuthorization();

  if (authorization.status !== 'authorized') {
    return {
      error:
        'This recovery session is invalid or has expired.',
    };
  }

  try {
    const supabase = await createClient();

    const { error } = await supabase.auth.updateUser({
      password,
    });

    if (error) {
      return {
        error: 'Unable to update this password.',
      };
    }

    const cookieStore = await cookies();

    cookieStore.set(RECOVERY_COOKIE, '', {
      ...recoveryCookieOptions(),
      maxAge: 0,
    });

    await supabase.auth.signOut();
  } catch {
    return {
      error: 'Unable to update this password.',
    };
  }

  redirect('/admin/login?reset=success');
}
