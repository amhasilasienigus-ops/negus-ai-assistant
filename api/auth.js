'use strict';

const ALLOWED_ORIGINS = new Set([
  'https://amhasilasienigus-ops.github.io',
  'https://negus-ai-assistant.vercel.app'
]);

function cors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  const allowed = String(process.env.NEGUS_ALLOWED_EMAIL || '').trim().toLowerCase();
  if (!base || !key || !allowed) return res.status(503).json({ error: 'Email sign-in is not configured. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and NEGUS_ALLOWED_EMAIL.' });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const email = String(body.email || '').trim().toLowerCase();
  if (!email || email !== allowed) return res.status(403).json({ error: 'This email is not authorized for NEGUS AI.' });

  try {
    if (body.action === 'send') {
      const response = await fetch(base + '/auth/v1/otp', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, create_user: true })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) return res.status(response.status).json({ error: payload.msg || payload.message || payload.error_description || 'Could not send the email code.' });
      return res.status(200).json({ ok: true, message: 'Verification code sent.' });
    }
    if (body.action === 'refresh') {
      const refreshToken = String(body.refresh_token || '').trim();
      if (!refreshToken) return res.status(400).json({ error: 'Session refresh token is missing.' });
      const response = await fetch(base + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token || String(payload.user?.email || '').trim().toLowerCase() !== allowed) {
        return res.status(401).json({ error: 'Email session expired. Sign in again.' });
      }
      return res.status(200).json({ ok: true, access_token: payload.access_token, refresh_token: payload.refresh_token, expires_at: payload.expires_at || (Math.floor(Date.now() / 1000) + Number(payload.expires_in || 3600)), user: { email: allowed } });
    }
    if (body.action === 'verify') {
      const token = String(body.token || '').trim();
      if (!/^\d{6,8}$/.test(token)) return res.status(400).json({ error: 'Enter the verification code from your email.' });
      const response = await fetch(base + '/auth/v1/verify', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, token, type: 'email' })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token) return res.status(response.status || 401).json({ error: payload.msg || payload.message || payload.error_description || 'Email code is invalid or expired.' });
      if (String(payload.user?.email || '').trim().toLowerCase() !== allowed) return res.status(403).json({ error: 'This email is not authorized for NEGUS AI.' });
      return res.status(200).json({ ok: true, access_token: payload.access_token, refresh_token: payload.refresh_token, expires_at: payload.expires_at, user: { email: allowed } });
    }
    return res.status(400).json({ error: 'Unknown authentication action.' });
  } catch (error) {
    console.error('NEGUS email auth error:', error?.message || error);
    return res.status(503).json({ error: 'Email authentication service is temporarily unavailable.' });
  }
};
