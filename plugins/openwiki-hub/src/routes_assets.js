import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TOKEN_CSS_ASSETS = new Set([
  "faserf-tokens.css",
  "faserf-themes.css",
  "faserf-base.css",
]);

const FONT_TYPES = new Map([
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".ttf", "font/ttf"],
]);

async function readFirstAvailable(candidates) {
  for (const filePath of candidates) {
    try {
      return await fsp.readFile(filePath);
    } catch {
      // Try next candidate path.
    }
  }
  return null;
}

async function readOpenwikiAsset(fileName) {
  const candidates = [
    path.join("/usr/local/lib/node_modules/openwiki/dist/visualize", fileName),
    path.join(ROOT_DIR, "node_modules/openwiki/dist/visualize", fileName),
  ];
  const buf = await readFirstAvailable(candidates);
  return buf ? buf.toString("utf8") : null;
}

export async function handleAssetRoutes(req, res, pathname) {
  // 1. FaserF Design System v10 assets (@faserf/tokens + @faserf/ui-core)
  if (pathname.startsWith("/assets/faserf-")) {
    const fileName = pathname.slice("/assets/".length);
    if (TOKEN_CSS_ASSETS.has(fileName)) {
      const css = await readFirstAvailable([
        path.join(ROOT_DIR, "node_modules/@faserf/tokens", fileName),
        path.join(ROOT_DIR, "vendor", fileName),
      ]);
      if (css) {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        res.end(css);
      } else {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end(`Asset not found: ${fileName}`);
      }
      return true;
    }

    if (fileName === "faserf-ui-core.css") {
      const css = await readFirstAvailable([
        path.join(ROOT_DIR, "node_modules/@faserf/ui-core/dist/ui-core.css"),
        path.join(ROOT_DIR, "vendor/ui-core.css"),
      ]);
      if (css) {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        res.end(css);
      } else {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("Asset not found: faserf-ui-core.css");
      }
      return true;
    }
  }

  // 1a. Self-hosted fonts referenced by faserf-themes.css (./fonts/*)
  if (pathname.startsWith("/assets/fonts/")) {
    const fontName = pathname.slice("/assets/fonts/".length);
    if (!/^[a-zA-Z0-9._-]+$/.test(fontName)) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("Invalid font path");
      return true;
    }
    const ext = path.extname(fontName).toLowerCase();
    const contentType = FONT_TYPES.get(ext);
    if (!contentType) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Unsupported font format");
      return true;
    }
    const data = await readFirstAvailable([
      path.join(ROOT_DIR, "node_modules/@faserf/tokens/fonts", fontName),
      path.join(ROOT_DIR, "vendor/fonts", fontName),
    ]);
    if (data) {
      res.writeHead(200, {
        "content-type": contentType,
        "cache-control": "public, max-age=31536000, immutable",
      });
      res.end(data);
    } else {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end(`Font not found: ${fontName}`);
    }
    return true;
  }

  if (pathname === "/assets/styles.css") {
    const css = await readOpenwikiAsset("styles.css");
    if (css !== null) {
      res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
      res.end(css);
    } else {
      res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
      res.end("/* openwiki visualize styles unavailable in this environment */\n");
    }
    return true;
  }

  if (pathname === "/assets/client-lib.js") {
    const js = await readOpenwikiAsset("client-lib.js");
    if (js !== null) {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      res.end(js);
    } else {
      res.writeHead(404, { "content-type": "text/javascript; charset=utf-8" });
      res.end("/* client-lib.js unavailable */\n");
    }
    return true;
  }

  if (pathname === "/assets/client.js") {
    let js = await readOpenwikiAsset("client.js");
    if (js === null) {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      res.end("/* openwiki visualize client.js unavailable */\n");
      return true;
    }
    // Patch graphUrl to load repo-specific graph
    js = js.replace(
      'const graphUrl = isStaticExport ? "./graph.json" : "/api/graph";',
      'const graphUrl = `/api/graph?repo=${encodeURIComponent(window.__REPO__ || "")}`;'
    );
    js = js.replace('from "./client-lib.js"', 'from "/assets/client-lib.js"');
    // Guarantee initial reader render even if firstTime flag or anchorId edge cases trigger
    js = js.replace(
      "void load(true).then(() => {",
      'void load(true).then(() => { setTimeout(() => { if (!readerId && graph && graph.nodes && graph.nodes.length) { const n = graph.nodes.find(x => x.id === "index" || x.id === "architecture") || graph.nodes[0]; if (n) selectNode(n.id); } }, 200);'
    );
    // Inject code copy buttons after detail render
    js = js.replace(
      "renderMermaid();",
      `renderMermaid();
    $("#detail").querySelectorAll("pre").forEach(pre => {
      if (pre.querySelector(".copy-code-btn") || pre.classList.contains("mermaid")) return;
      const btn = document.createElement("button");
      btn.className = "copy-code-btn";
      btn.textContent = "Copy";
      btn.onclick = () => {
        navigator.clipboard.writeText(pre.querySelector("code")?.textContent || pre.textContent);
        btn.textContent = "Copied!";
        setTimeout(() => { btn.textContent = "Copy"; }, 2000);
      };
      pre.appendChild(btn);
    });`
    );
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(js);
    return true;
  }

  // 1b. SSE Events
  if (pathname === "/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write("retry: 3000\n\n");
    const interval = setInterval(() => {
      res.write(": keepalive\n\n");
    }, 15000);
    req.on("close", () => clearInterval(interval));
    return true;
  }

  return false;
}
