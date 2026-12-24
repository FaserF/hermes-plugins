import { VISUALIZER_STYLES } from "./visualizer_styles.js";
import { THEME_INIT_SCRIPT, THEME_CYCLE_SCRIPT } from "./theme_helper.js";

export function getVisualizerHtml(repo) {
  return `<!doctype html>
<html lang="en" data-faserf-theme="dark" data-faserf-eco="app" data-static-export="false">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${repo} · AetherCode Wiki</title>
  <script>${THEME_INIT_SCRIPT}</script>
  <script src="https://cdn.jsdelivr.net/npm/force-graph@1.49.5/dist/force-graph.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dompurify@3.4.12/dist/purify.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/mermaid@11.16.0/dist/mermaid.min.js"></script>
  <link rel="stylesheet" href="/assets/faserf-tokens.css" />
  <link rel="stylesheet" href="/assets/faserf-themes.css" />
  <link rel="stylesheet" href="/assets/faserf-base.css" />
  <link rel="stylesheet" href="/assets/faserf-ui-core.css" />
  <link rel="stylesheet" href="/assets/styles.css" />
  <style>
${VISUALIZER_STYLES}
  </style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <a href="/" class="brand-home-link">
      <div class="brand-logo-icon" aria-hidden="true">A</div>
      <span class="brand-wordmark">AetherCode</span>
    </a>
    <div class="divider"></div>
    <nav class="cw-breadcrumbs" aria-label="Breadcrumb">
      <a href="/">Home</a>
      <span class="cw-sep">/</span>
      <span class="cw-current-repo">${repo}</span>
    </nav>
  </div>
  <div class="spacer"></div>
  <div class="control">
    <input class="search" id="search" type="search" placeholder="Search pages..." aria-label="Search wiki pages" />
    <select class="filter" id="filter" aria-label="Filter page type"><option value="">All Types</option></select>
  </div>
  <button type="button" id="regen-btn" class="gen-btn" style="display:none;" onclick="triggerRegen()">Rebuild Index</button>
  <div class="live-pill" id="live"><span class="live-dot"></span><span id="live-text">Live</span></div>
  <button type="button" class="icon-btn" id="toggle-graph" title="Toggle graph view" aria-label="Toggle graph view">⛶</button>
  <button type="button" class="icon-btn" id="theme" title="Toggle theme" aria-label="Switch theme (dark, oled, light)" onclick="cycleOpenWikiTheme()">◐</button>
  <div id="auth-status-container" class="auth-status-container"></div>
</header>
<div id="status-banner" class="gen-banner" style="display:none;">
  <div class="gen-banner-top">
    <div class="gen-banner-title">
      <div class="gen-spinner" id="gen-spinner"></div>
      <span id="gen-headline">Analyzing &amp; Synthesizing Architecture...</span>
    </div>
    <div class="gen-stats">
      <span>Progress: <strong id="gen-pct">0%</strong></span>
      <span>Learned ETA: <strong id="gen-eta">Calculating...</strong></span>
    </div>
  </div>
  <div class="gen-progress-bar-bg">
    <div class="gen-progress-bar-fill" id="gen-progress-fill"></div>
  </div>
  <div class="gen-steps-track" id="gen-steps-track"></div>
</div>
<main class="main" id="main">
  <nav class="sidebar" id="sidebar" aria-label="Wiki pages"></nav>
  <div id="graph">
    <div class="graph-overlay" id="graph-overlay">
      <div class="graph-hint" id="hint"><b>Drag</b> to pan · <b>Scroll</b> to zoom · <b>Click</b> a node to read</div>
      <div class="legend" id="legend"></div>
    </div>
  </div>
  <div class="splitter" id="splitter" title="Drag to resize"></div>
  <div class="detail" id="detail">
    <div class="empty">
      <div>Select a page to read it, or explore the graph.</div>
    </div>
  </div>
</main>
<div class="toast" id="toast">Wiki updated</div>
<script>
  ${THEME_CYCLE_SCRIPT}
  window.__REPO__ = "${repo}";

  async function checkAuthStatus() {
    try {
      const res = await fetch("/api/auth/me");
      const data = await res.json();
      const container = document.getElementById("auth-status-container");
      if (data.authenticated) {
        container.innerHTML = '<span class="vis-auth-user"><span>●</span> ' + (data.profile?.first_name || data.user) + '</span>';
        const regen = document.getElementById("regen-btn");
        if (regen) regen.style.display = "inline-flex";
      } else {
        container.innerHTML = '<a href="/" class="vis-auth-guest">Guest Mode</a>';
      }
    } catch (e) {
      console.warn("Auth check error:", e);
    }
  }
  checkAuthStatus();

  async function triggerRegen() {
    const btn = document.getElementById("regen-btn");
    if (btn) { btn.disabled = true; btn.textContent = "Triggering..."; }
    try {
      await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: window.__REPO__ })
      });
      pollProgress();
    } catch (e) {
      alert("Failed to trigger index build: " + e.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Rebuild Index"; }
    }
  }

  let pollInterval = null;
  async function pollProgress() {
    try {
      const res = await fetch("/api/status?repo=" + encodeURIComponent(window.__REPO__));
      if (!res.ok) return;
      const data = await res.json();
      const banner = document.getElementById("status-banner");
      if (data.status === "generating") {
        banner.style.display = "flex";
        document.getElementById("gen-headline").textContent = data.currentStep || "Generating Architecture Documentation...";
        document.getElementById("gen-pct").textContent = data.percent + "%";
        document.getElementById("gen-progress-fill").style.width = data.percent + "%";
        document.getElementById("gen-eta").textContent = data.etaHuman || (data.etaSeconds + "s");

        const stepsTrack = document.getElementById("gen-steps-track");
        const allSteps = [
          ...(data.completedSteps || []).map(s => ({ name: s, state: "completed" })),
          ...(data.currentStep ? [{ name: data.currentStep, state: "active" }] : []),
          ...(data.remainingSteps || []).map(s => ({ name: s, state: "pending" }))
        ];

        stepsTrack.innerHTML = allSteps.map(step => {
          const icon = step.state === "completed" ? "✓" : (step.state === "active" ? "●" : "○");
          return '<span class="gen-step-pill ' + step.state + '"><span>' + icon + '</span>' + step.name + '</span>';
        }).join("");

        if (!pollInterval) {
          pollInterval = setInterval(pollProgress, 2500);
        }
      } else if (data.status === "ready") {
        if (banner.style.display !== "none") {
          banner.style.display = "none";
          if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
          window.location.reload();
        }
      } else {
        banner.style.display = "none";
      }
    } catch (e) {
      console.warn("Status poll error:", e);
    }
  }
  pollProgress();
</script>
<script type="module" src="/assets/client.js"></script>
</body>
</html>`;
}
