export const DELETE_CONFIRMATION_PHRASE = 'HESABIMI SİL';
export const EMAIL_REQUEST_COOLDOWN_MS = 60_000;
const REQUESTED_AT_KEY = 'mc-legal-delete-requested-at';

export function cooldownRemaining(storage, now = Date.now()) {
  try {
    const until = Number(storage?.getItem(REQUESTED_AT_KEY) || 0);
    return Number.isFinite(until) ? Math.max(0, until - now) : 0;
  } catch {
    return 0;
  }
}

export async function requestDeletionLink({ auth, email, redirectTo, storage, now = Date.now() }) {
  const address = typeof email === 'string' ? email.trim() : '';
  if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { status: 'invalid_email' };
  if (cooldownRemaining(storage, now) > 0) return { status: 'cooldown' };

  try { storage?.setItem(REQUESTED_AT_KEY, String(now + EMAIL_REQUEST_COOLDOWN_MS)); } catch { /* Supabase Auth still rate-limits requests server-side. */ }
  try {
    await auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: false, emailRedirectTo: redirectTo }
    });
  } catch { /* Keep the response identical for missing accounts and provider failures. */ }
  return { status: 'submitted' };
}

export async function readVerifiedSession(auth) {
  try {
    const { data, error } = await auth.getSession();
    const session = !error ? data?.session : null;
    if (!session?.access_token || !session?.user?.id) return { authenticated: false, email: null };
    return { authenticated: true, email: typeof session.user.email === 'string' ? session.user.email : null };
  } catch {
    return { authenticated: false, email: null };
  }
}

export async function deleteOwnAccount(client, { confirmed, phrase }) {
  if (confirmed !== true || phrase !== DELETE_CONFIRMATION_PHRASE) return { status: 'confirmation_required' };
  const identity = await readVerifiedSession(client.auth);
  if (!identity.authenticated) return { status: 'authentication_required' };

  try {
    const { data, error } = await client.functions.invoke('account-deletion', {
      body: { confirm: DELETE_CONFIRMATION_PHRASE }
    });
    if (error || data?.deleted !== true) return { status: 'retryable_failure' };
  } catch {
    return { status: 'retryable_failure' };
  }

  try { await client.auth.signOut({ scope: 'local' }); } catch { /* Deletion is already confirmed by the server. */ }
  return { status: 'deleted' };
}
