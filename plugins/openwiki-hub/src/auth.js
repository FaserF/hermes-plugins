import crypto from "node:crypto";
import {
  ALLOWED_USER_ID,
  BOT_TOKEN,
  COOKIE_NAME,
  PUBLIC_WHITELIST,
  SESSION_SECRET,
} from "./config.js";

// In-memory cache for synced user roles from Hermes / Jarvis Hub
let cachedUsers = new Map();
let lastUserSyncTime = 0;

export function hasCachedUser(userId) {
  return cachedUsers.has(userId);
}

export async function syncUsersFromHermes() {
  const now = Date.now();
  if (now - lastUserSyncTime < 30000 && cachedUsers.size > 0) {
    return cachedUsers;
  }
  try {
    const res = await fetch("http://jarvis-hub:8090/api/users", {
      headers: { Authorization: `Bearer ${process.env.HUB_API_KEY || ""}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.users)) {
        const nextMap = new Map();
        for (const u of data.users) {
          nextMap.set(String(u.id), u);
        }
        cachedUsers = nextMap;
        lastUserSyncTime = now;
      }
    }
  } catch (err) {
    console.warn("Could not sync users from Hermes / Jarvis Hub:", err.message);
  }
  return cachedUsers;
}

export function verifyTelegramLoginWidget(data) {
  if (!data || !data.hash || !BOT_TOKEN) return null;
  try {
    const received = data.hash;
    const checkString = Object.keys(data)
      .filter((k) => k !== "hash")
      .sort()
      .map((k) => `${k}=${data[k]}`)
      .join("\n");
    const secret = crypto.createHash("sha256").update(BOT_TOKEN).digest();
    const calculated = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
    if (calculated !== received) return null;
    return String(data.id || "");
  } catch {
    return null;
  }
}

export function verifyTelegramInitData(initData) {
  if (!initData || !BOT_TOKEN) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;
    params.delete("hash");
    const sorted = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const calculated = crypto.createHmac("sha256", secret).update(sorted).digest("hex");
    if (calculated !== hash) return null;
    const userStr = params.get("user");
    if (!userStr) return null;
    const user = JSON.parse(userStr);
    return user?.id ? String(user.id) : null;
  } catch {
    return null;
  }
}

export function makeSessionToken(userId) {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400; // 30 days
  const payload = `${userId}.${exp}`;
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

export function verifySessionCookie(cookieHeader) {
  if (!cookieHeader) return null;
  try {
    const cookies = Object.fromEntries(cookieHeader.split(";").map((c) => c.trim().split("=")));
    const token = cookies[COOKIE_NAME];
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [userId, exp, sig] = parts;
    if (parseInt(exp, 10) < Math.floor(Date.now() / 1000)) return null;
    const expectedSig = crypto
      .createHmac("sha256", SESSION_SECRET)
      .update(`${userId}.${exp}`)
      .digest("hex");
    if (sig === expectedSig) return userId;
  } catch {}
  return null;
}

export function authenticateRequest(req) {
  const initData = req.headers["x-telegram-init-data"];
  const uidFromInit = verifyTelegramInitData(initData);
  if (uidFromInit && (ALLOWED_USER_ID.includes(uidFromInit) || cachedUsers.has(uidFromInit))) {
    const uProfile = cachedUsers.get(uidFromInit) || {
      id: uidFromInit,
      role: "owner",
      first_name: "Fabian",
    };
    return { authenticated: true, user: uidFromInit, profile: uProfile };
  }
  const uidFromCookie = verifySessionCookie(req.headers.cookie);
  if (uidFromCookie && (ALLOWED_USER_ID.includes(uidFromCookie) || cachedUsers.has(uidFromCookie))) {
    const uProfile = cachedUsers.get(uidFromCookie) || {
      id: uidFromCookie,
      role: "owner",
      first_name: "Fabian",
    };
    return { authenticated: true, user: uidFromCookie, profile: uProfile };
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    const validKeys = [
      process.env.OMNIROUTE_API_KEY,
      process.env.PASEO_API_KEY,
      process.env.HUB_API_KEY,
      process.env.ORCHESTRATOR_API_KEY,
    ].filter(Boolean);
    if (bearer && validKeys.includes(bearer)) {
      return {
        authenticated: true,
        user: "admin",
        profile: { role: "owner", first_name: "Admin" },
      };
    }
  }
  return { authenticated: false, user: null, profile: null };
}

export function isRepoAllowed(owner, repo, authenticated) {
  if (authenticated) return true;
  return PUBLIC_WHITELIST.includes(owner.toLowerCase());
}
