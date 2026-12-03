'use strict';

const ALLOWED_EMAIL = String(process.env.NEGUS_ALLOWED_EMAIL || '').trim().toLowerCase();
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';

async function requireNegusAuth(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\\s+(.+)$/i);
  if (!match || !SUPABASE_URL || !SUPABASE_KEY || !ALLOWED_EMAIL) {
    return { ok: false, status: 401, error: 'NEGUS email sign-in required.' };
  }
  try {
    const response = await fetch(SUPABASE_URL + '/auth/v1/user', {
      method: 'GET',
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + match[1], Accept: 'application/json' },
      cache: 'no-store'
    });
    if (!response.ok) return { ok: false, status: 401, error: 'Email session expired. Sign in again.' };
    const user = await response.json();
    if (String(user.email || '').trim().toLowerCase() !== ALLOWED_EMAIL) {
      return { ok: false, status: 403, error: 'This email is not authorized for NEGUS AI.' };
    }
    return { ok: true, user };
  } catch (_) {
    return { ok: false, status: 503, error: 'Could not verify the NEGUS email session.' };
  }
}

module.exports = { requireNegusAuth };
