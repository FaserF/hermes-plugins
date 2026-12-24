import fs from 'node:fs/promises';
import path from 'node:path';

const GOOGLE_MCP_DIR = process.env.GOOGLE_MCP_DIR || '/app/data/.google-services-mcp';
const GOOGLE_MCP_CLIENT_ID = process.env.GOOGLE_MCP_CLIENT_ID || '';
const GOOGLE_MCP_CLIENT_SECRET = process.env.GOOGLE_MCP_CLIENT_SECRET || '';
export const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function getGoogleAccessToken() {
  try {
    const configRaw = await fs.readFile(path.join(GOOGLE_MCP_DIR, 'config.json'), 'utf8').catch(() => '{}');
    const config = JSON.parse(configRaw);
    const clientId = GOOGLE_MCP_CLIENT_ID || config.clientId || '';
    const clientSecret = GOOGLE_MCP_CLIENT_SECRET || config.clientSecret || '';
    const accountName = config.defaultAccount || 'default';
    const accountPath = path.join(GOOGLE_MCP_DIR, 'accounts', `${accountName}.json`);
    const accountRaw = await fs.readFile(accountPath, 'utf8');
    const account = JSON.parse(accountRaw);

    if (account.accessToken && account.expiryDate && Date.now() < account.expiryDate - 60000) {
      return account.accessToken;
    }

    if (account.refreshToken && clientId && clientSecret) {
      const params = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: account.refreshToken,
        grant_type: 'refresh_token',
      });
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.access_token) {
          account.accessToken = data.access_token;
          account.expiryDate = Date.now() + (data.expires_in || 3600) * 1000;
          await fs.writeFile(accountPath, JSON.stringify(account, null, 2), 'utf8').catch(() => {});
          return account.accessToken;
        }
      }
    }
    return account.accessToken || null;
  } catch {
    return null;
  }
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export function extractVideoId(input) {
  const raw = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.slice(1).split('/')[0];
    }
    if (u.searchParams.has('v')) {
      return u.searchParams.get('v');
    }
    const shortsMatch = u.pathname.match(/\/(?:shorts|embed|v)\/([a-zA-Z0-9_-]{11})/);
    if (shortsMatch) return shortsMatch[1];
  } catch {
    const m = raw.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }
  return raw;
}

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)));
}

export function parseChaptersFromDescription(description) {
  const chapters = [];
  const lines = String(description || '').split('\n');
  const timeRegex = /(?:^|\s)((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\s+|-+|\s*[-–—]\s*)(.+)$/;
  for (const line of lines) {
    const m = line.trim().match(timeRegex);
    if (m) {
      chapters.push({ timestamp: m[1].trim(), title: m[2].trim() });
    }
  }
  return chapters;
}
