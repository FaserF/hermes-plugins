import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { handleAssetRoutes } from "../src/routes_assets.js";
import { HTML_INDEX } from "../src/templates/index.js";
import { getAccessRestrictedHtml } from "../src/templates/access_restricted.js";
import { getVisualizerHtml } from "../src/templates/visualizer.js";

const require = createRequire(import.meta.url);
const pwPath = process.env.PLAYWRIGHT_PATH || "playwright";
const { chromium } = require(pwPath);

const SHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "/root/.gemini/antigravity-cli/brain/50b54a97-ebbc-4cde-944a-fb4527173f53/openwiki-hub";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
];

const THEMES = ["light", "dark", "oled"];

const PAGES = [
  { name: "index", path: "/" },
  { name: "access-restricted", path: "/restricted" },
  { name: "visualizer", path: "/github.com/FaserF/ShieldDNS" },
];

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      const { pathname } = urlObj;

      if (await handleAssetRoutes(req, res, pathname)) return;

      if (pathname === "/api/repos") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            authenticated: false,
            repos: [
              {
                repo: "FaserF/ShieldDNS",
                status: "ready",
                pages_count: 14,
                last_indexed_at: "2026-12-20T12:00:00Z",
              },
              {
                repo: "FaserF/repo-template",
                status: "generating",
                pages_count: 8,
                last_indexed_at: "2026-12-23T09:00:00Z",
              },
            ],
          })
        );
        return;
      }

      if (pathname === "/api/auth/me") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ authenticated: false }));
        return;
      }

      if (pathname === "/api/auth/oidc/config") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            oidc_providers: [],
            telegram_legacy_widget_enabled: false,
            telegram_auto_sso: false,
          })
        );
        return;
      }

      if (pathname === "/api/status") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ready" }));
        return;
      }

      if (pathname === "/restricted") {
        res.writeHead(403, { "content-type": "text/html; charset=utf-8" });
        res.end(getAccessRestrictedHtml("private-org", "secret-repo", ""));
        return;
      }

      if (pathname === "/github.com/FaserF/ShieldDNS") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(getVisualizerHtml("FaserF/ShieldDNS"));
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(HTML_INDEX);
        return;
      }

      res.writeHead(404);
      res.end("Not found");
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  await fs.mkdir(SHOT_DIR, { recursive: true });
  const { server, baseUrl } = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  const shots = [];

  try {
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme === "light" ? "light" : "dark",
        });
        const page = await context.newPage();

        await page.route("https://cdn.jsdelivr.net/**", (route) =>
          route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
        );

        const consoleErrors = [];
        const pageErrors = [];
        page.on("console", (msg) => {
          if (msg.type() === "error") {
            const loc = msg.location()?.url || "";
            if (loc.includes("/restricted")) return;
            consoleErrors.push(`${msg.text()} (${loc})`);
          }
        });
        page.on("pageerror", (err) => pageErrors.push(err.message));

        for (const pg of PAGES) {
          const url = `${baseUrl}${pg.path}?theme=${theme}`;
          await page.goto(url, { waitUntil: "load", timeout: 10000 });
          await page.waitForTimeout(250);

          const check = await page.evaluate(() => {
            const doc = document.documentElement;
            const cs = getComputedStyle(doc);
            return {
              scrollWidth: doc.scrollWidth,
              innerWidth: window.innerWidth,
              theme: doc.getAttribute("data-faserf-theme"),
              oled: doc.hasAttribute("data-faserf-oled"),
              bg: cs.getPropertyValue("--faserf-bg").trim(),
              surface: cs.getPropertyValue("--faserf-surface").trim(),
            };
          });

          if (check.scrollWidth > check.innerWidth) {
            errors.push(
              `OVERFLOW ${pg.name} ${vp.name}(${vp.width}x${vp.height}) ${theme}: scrollWidth=${check.scrollWidth} > innerWidth=${check.innerWidth}`
            );
          }
          if (theme === "oled" && !check.oled) {
            errors.push(`OLED_ATTR_MISSING ${pg.name} ${vp.name}`);
          }
          if (theme === "light" && check.theme !== "light") {
            errors.push(`LIGHT_ATTR_MISMATCH ${pg.name} ${vp.name}: ${check.theme}`);
          }
          if (!check.bg || !check.surface) {
            errors.push(`TOKEN_MISSING ${pg.name} ${vp.name} ${theme}: bg=${check.bg} surface=${check.surface}`);
          }

          // Save key screenshots (all desktop themes + mobile dark/light + tablet dark)
          const shouldCapture =
            vp.name === "desktop" ||
            (vp.name === "mobile" && (theme === "dark" || theme === "light")) ||
            (vp.name === "tablet" && theme === "dark");
          if (shouldCapture) {
            const file = path.join(SHOT_DIR, `${pg.name}-${vp.width}x${vp.height}-${theme}.png`);
            await page.screenshot({ path: file, fullPage: true });
            shots.push(file);
          }
        }

        if (consoleErrors.length) {
          errors.push(`CONSOLE_ERROR ${vp.name} ${theme}: ${consoleErrors.join(" | ")}`);
        }
        if (pageErrors.length) {
          errors.push(`PAGE_ERROR ${vp.name} ${theme}: ${pageErrors.join(" | ")}`);
        }
        console.log(`  ok ${vp.name} (${vp.width}x${vp.height}) ${theme}`);

        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    server.close();
  }

  console.log(`Checked ${PAGES.length * VIEWPORTS.length * THEMES.length} combinations.`);
  console.log(`Screenshots (${shots.length}):`);
  for (const s of shots) console.log(`  ${s}`);

  if (errors.length) {
    console.error("FAILURES:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log("ALL_SMOKE_CHECKS_PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
