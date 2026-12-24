import fs from 'node:fs/promises';

export const KEEP_EMAIL = process.env.GOOGLE_KEEP_EMAIL || 'fabianseitz98@gmail.com';
const ENV_PATHS = ['/opt/docker/stacks/jarvis/.env', '/host/opt/docker/stacks/jarvis/.env'];
const ANDROID_ID = process.env.GOOGLE_KEEP_ANDROID_ID || '';
const CLIENT_SIG = process.env.GOOGLE_KEEP_CLIENT_SIG || (ANDROID_ID ? `${ANDROID_ID}54f8b19af05ec6562ced5788` : '');
const AUTH_URL = 'https://android.clients.google.com/auth';
const SCOPES = 'oauth2:https://www.googleapis.com/auth/memento https://www.googleapis.com/auth/reminders';

let cachedAuthToken = null;
let cachedAuthExpiryMs = 0;
let cachedMasterToken = null;

export function getCachedMasterToken() {
  return cachedMasterToken;
}

export function resetAuthTokenCache() {
  cachedAuthToken = null;
  cachedAuthExpiryMs = 0;
}

export async function fetchMasterTokenFromHA() {
  const haUrl = process.env.HA_MCP_URL;
  if (!haUrl) {
    throw new Error('HA_MCP_URL environment variable is missing.');
  }
  try {
    const payload = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: 'ha_get_integration', arguments: { domain: 'google_home' } },
    };
    const res = await fetch(haUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const raw = await res.text();
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        const obj = JSON.parse(line.slice(5).trim());
        for (const c of obj?.result?.content || []) {
          if (c.text) {
            const data = JSON.parse(c.text);
            for (const e of data.entries || []) {
              const tok = e.options?.master_token || e.data?.master_token;
              if (tok && String(tok).startsWith('aas_et/')) return String(tok).trim();
            }
          }
        }
      }
    }
  } catch { /* ignore */ }
  return null;
}

export async function persistMasterToken(newToken) {
  if (!newToken) return;
  cachedMasterToken = newToken;
  process.env.GOOGLE_MASTER_TOKEN = newToken;
  for (const p of ENV_PATHS) {
    try {
      const content = await fs.readFile(p, 'utf8');
      let updated = false;
      const lines = content.split(/\r?\n/).map((l) => {
        if (l.trim().startsWith('GOOGLE_MASTER_TOKEN=')) { updated = true; return `GOOGLE_MASTER_TOKEN="${newToken}"`; }
        return l;
      });
      if (!updated) lines.push(`GOOGLE_MASTER_TOKEN="${newToken}"`);
      await fs.writeFile(p, lines.join('\n'), 'utf8');
    } catch { /* ignore */ }
  }
}

export async function resolveMasterToken(forceHA = false) {
  if (!forceHA) {
    if (cachedMasterToken) return cachedMasterToken;
    if (process.env.GOOGLE_MASTER_TOKEN) return (cachedMasterToken = process.env.GOOGLE_MASTER_TOKEN.trim());
    for (const p of ENV_PATHS) {
      try {
        const content = await fs.readFile(p, 'utf8');
        for (const line of content.split(/\r?\n/)) {
          const t = line.trim();
          if (t.startsWith('GOOGLE_MASTER_TOKEN=')) return (cachedMasterToken = t.slice(20).trim().replace(/^["']|["']$/g, ''));
        }
      } catch { /* ignore */ }
    }
  }
  const haTok = await fetchMasterTokenFromHA();
  if (haTok) {
    await persistMasterToken(haTok);
    return haTok;
  }
  if (cachedMasterToken) return cachedMasterToken;
  throw new Error('GOOGLE_MASTER_TOKEN could not be resolved from environment, .env, or Home Assistant google_home');
}

export async function getKeepOAuthToken(forceRefresh = false) {
  if (!forceRefresh && cachedAuthToken && Date.now() < cachedAuthExpiryMs - 60000) return cachedAuthToken;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const masterToken = await resolveMasterToken(attempt === 2);
    const params = new URLSearchParams({
      accountType: 'HOSTED_OR_GOOGLE',
      Email: KEEP_EMAIL,
      has_permission: '1',
      EncryptedPasswd: masterToken,
      service: SCOPES,
      source: 'android',
      androidId: ANDROID_ID,
      app: 'com.google.android.keep',
      client_sig: CLIENT_SIG,
      device_country: 'de',
      operatorCountry: 'de',
      lang: 'de',
      sdk_version: '17',
      google_play_services_version: '240913000',
    });
    const res = await fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'User-Agent': 'GoogleAuth/1.4 (generic_x86 KK)', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });
    const text = await res.text();
    const parsed = {};
    for (const line of text.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) parsed[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    if (parsed.Auth) {
      cachedAuthToken = parsed.Auth;
      cachedAuthExpiryMs = Date.now() + Number(parsed.ExpiresInDurationSec || 3600) * 1000;
      return cachedAuthToken;
    }
    if (attempt === 1) {
      const haTok = await fetchMasterTokenFromHA();
      if (haTok) {
        await persistMasterToken(haTok);
        continue;
      }
    }
    throw new Error(`Google gpsoauth exchange failed: ${parsed.Error || text.slice(0, 200)}`);
  }
}
