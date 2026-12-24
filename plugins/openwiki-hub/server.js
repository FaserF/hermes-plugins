import http from "node:http";
import { HOST, PORT } from "./src/config.js";
import { authenticateRequest, isRepoAllowed } from "./src/auth.js";
import { handleAssetRoutes } from "./src/routes_assets.js";
import { handleAuthRoutes } from "./src/routes_auth.js";
import { handleApiRoutes } from "./src/routes_api.js";
import { getAccessRestrictedHtml } from "./src/templates/access_restricted.js";
import { HTML_INDEX } from "./src/templates/index.js";
import { getVisualizerHtml } from "./src/templates/visualizer.js";

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. Assets & SSE Events
  if (await handleAssetRoutes(req, res, pathname)) return;

  // 2. Auth Routes (health/me/forward/telegram/logout)
  if (await handleAuthRoutes(req, res, urlObj, pathname)) return;

  // 3. API Routes (health/repos/graph/generate/status)
  if (await handleApiRoutes(req, res, urlObj, pathname)) return;

  // 6. Navigation Routes (Google CodeWiki style)
  // Matching: /github.com/owner/name or /owner/name
  const match = pathname.match(/^\/(?:github\.com\/)?([a-zA-Z0-9_\-\.]+)\/([a-zA-Z0-9_\-\.]+)$/);
  if (match) {
    const owner = match[1];
    const name = match[2];
    const repo = `${owner}/${name}`;
    const auth = authenticateRequest(req);

    if (!isRepoAllowed(owner, name, auth.authenticated)) {
      res.writeHead(403, { "content-type": "text/html; charset=utf-8" });
      res.end(getAccessRestrictedHtml(owner, name, req.headers.host));
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(getVisualizerHtml(repo));
    return;
  }

  // 7. Home
  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(HTML_INDEX);
    return;
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("Not Found");
});

server.listen(PORT, HOST, () => {
  console.log(`OpenWiki Web Gateway listening on http://${HOST}:${PORT}`);
});
