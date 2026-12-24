import crypto from "node:crypto";
import {
  ALLOWED_USER_ID,
  BOT_USERNAME,
  COOKIE_NAME,
  SESSION_SECRET,
} from "./config.js";
import {
  authenticateRequest,
  hasCachedUser,
  makeSessionToken,
  syncUsersFromHermes,
  verifyTelegramLoginWidget,
} from "./auth.js";

export async function handleAuthRoutes(req, res, urlObj, pathname) {
  // 2b. Current user profile & Hermes synced rights
  if (pathname === "/api/auth/me") {
    await syncUsersFromHermes();
    const auth = authenticateRequest(req);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        authenticated: auth.authenticated,
        user: auth.user,
        profile: auth.profile || null,
        botUsername: BOT_USERNAME,
      })
    );
    return true;
  }

  // 2b-2. Direct session forwarding from Jarvis Hub: /api/auth/forward?token=...&redirect=...
  if (pathname === "/api/auth/forward" || (pathname === "/" && urlObj.searchParams.has("token"))) {
    await syncUsersFromHermes();
    const token = urlObj.searchParams.get("token");
    let validUid = null;
    if (token) {
      try {
        const parts = token.split(".");
        if (parts.length === 3) {
          const [userId, exp, sig] = parts;
          if (parseInt(exp, 10) >= Math.floor(Date.now() / 1000)) {
            const expectedSig = crypto
              .createHmac("sha256", SESSION_SECRET)
              .update(`${userId}.${exp}`)
              .digest("hex");
            if (sig === expectedSig && (ALLOWED_USER_ID.includes(userId) || hasCachedUser(userId))) {
              validUid = userId;
            }
          }
        }
      } catch {}
    }

    if (validUid) {
      const sessionCookie = makeSessionToken(validUid);
      let targetLoc = urlObj.searchParams.get("redirect") || "/";
      if (!targetLoc.startsWith("/") || targetLoc.startsWith("//")) targetLoc = "/";
      res.writeHead(302, {
        "Set-Cookie": `${COOKIE_NAME}=${sessionCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`,
        Location: targetLoc,
      });
      res.end();
      return true;
    }
  }

  // 2c. Telegram Login Callback
  if (pathname === "/api/auth/telegram") {
    await syncUsersFromHermes();
    const queryData = Object.fromEntries(urlObj.searchParams.entries());
    let uid = verifyTelegramLoginWidget(queryData);
    if (!uid && req.method === "POST") {
      try {
        let rawBody = "";
        for await (const chunk of req) rawBody += chunk;
        const parsed = JSON.parse(rawBody || "{}");
        uid = verifyTelegramLoginWidget(parsed);
      } catch {}
    }

    if (!uid) {
      res.writeHead(403, { "content-type": "text/html; charset=utf-8" });
      res.end(
        "<h1>Authentication Failed</h1><p>Telegram signature could not be verified.</p><a href='/'>Return to Home</a>"
      );
      return true;
    }

    let targetLoc = urlObj.searchParams.get("redirect") || "/";
    if (!targetLoc.startsWith("/") || targetLoc.startsWith("//")) targetLoc = "/";

    const sessionCookie = makeSessionToken(uid);
    res.writeHead(302, {
      "Set-Cookie": `${COOKIE_NAME}=${sessionCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`,
      Location: targetLoc,
    });
    res.end();
    return true;
  }

  // 2d. Logout
  if (pathname === "/api/auth/logout") {
    res.writeHead(302, {
      "Set-Cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      Location: "/",
    });
    res.end();
    return true;
  }

  return false;
}
