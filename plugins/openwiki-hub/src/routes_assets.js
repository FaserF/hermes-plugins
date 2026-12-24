import fsp from "node:fs/promises";
import path from "node:path";
import { ROOT_DIR } from "./config.js";

const VENDOR_ASSETS = new Set([
  "/assets/faserf-tokens.css",
  "/assets/faserf-themes.css",
  "/assets/faserf-base.css",
]);

export async function handleAssetRoutes(req, res, pathname) {
  // 1. Assets (FaserF Design System v5 vendored CSS tokens)
  if (VENDOR_ASSETS.has(pathname)) {
    try {
      const fileName = pathname.slice("/assets/".length);
      const css = await fsp.readFile(path.join(ROOT_DIR, "vendor", fileName), "utf8");
      res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
      res.end(css);
    } catch (e) {
      res.writeHead(404);
      res.end(e.message);
    }
    return true;
  }

  if (pathname === "/assets/styles.css") {
    try {
      const css = await fsp.readFile(
        "/usr/local/lib/node_modules/openwiki/dist/visualize/styles.css",
        "utf8"
      );
      res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
      res.end(css);
    } catch (e) {
      res.writeHead(500);
      res.end(e.message);
    }
    return true;
  }

  if (pathname === "/assets/client-lib.js") {
    try {
      const js = await fsp.readFile(
        "/usr/local/lib/node_modules/openwiki/dist/visualize/client-lib.js",
        "utf8"
      );
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      res.end(js);
    } catch (e) {
      res.writeHead(500);
      res.end(e.message);
    }
    return true;
  }

  if (pathname === "/assets/client.js") {
    try {
      let js = await fsp.readFile(
        "/usr/local/lib/node_modules/openwiki/dist/visualize/client.js",
        "utf8"
      );
      // Patch graphUrl to load repo-specific graph
      js = js.replace(
        'const graphUrl = isStaticExport ? "./graph.json" : "/api/graph";',
        'const graphUrl = `/api/graph?repo=${encodeURIComponent(window.__REPO__ || "")}`;'
      );
      js = js.replace("import { colorsForTypes,", "import { colorsForTypes,");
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
    } catch (e) {
      res.writeHead(500);
      res.end(e.message);
    }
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
