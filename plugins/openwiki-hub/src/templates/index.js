import { INDEX_STYLES } from "./index_styles.js";
import { INDEX_SCRIPT } from "./index_script.js";
import { THEME_INIT_SCRIPT, THEME_CYCLE_SCRIPT } from "./theme_helper.js";

export const HTML_INDEX = `<!doctype html>
<html lang="en" data-faserf-theme="dark" data-faserf-eco="app">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>AetherCode Wiki · Autonomous Code Architecture Intelligence</title>
  <script>${THEME_INIT_SCRIPT}</script>
  <link rel="stylesheet" href="/assets/faserf-tokens.css" />
  <link rel="stylesheet" href="/assets/faserf-themes.css" />
  <link rel="stylesheet" href="/assets/faserf-base.css" />
  <link rel="stylesheet" href="/assets/faserf-ui-core.css" />
  <style>
${INDEX_STYLES}
  </style>
</head>
<body>
  <header class="nav">
    <a href="/" class="brand-wrap">
      <div class="brand-logo" aria-hidden="true">A</div>
      <div class="brand-name">AetherCode <span class="brand-pill">Architecture Intelligence</span></div>
    </a>
    <div class="auth-wrap">
      <div id="auth-status" class="auth-badge">
        <span id="auth-dot" class="auth-dot"></span> <span id="auth-label">Checking Access...</span>
      </div>
      <div id="auth-actions"></div>
      <button type="button" id="themeToggle" class="theme-toggle-btn" onclick="cycleOpenWikiTheme()" aria-label="Switch theme (dark, oled, light)" title="Switch theme">◐</button>
    </div>
  </header>

  <!-- Telegram Login Modal -->
  <div id="loginModal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="loginModalTitle">
    <div class="modal-box">
      <button type="button" class="modal-close" onclick="closeLoginModal()" aria-label="Close login modal">&times;</button>
      <div class="modal-icon" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/>
        </svg>
      </div>
      <h2 id="loginModalTitle">Connect via Jarvis Hub</h2>
      <p>Authenticate with your Telegram account to unlock access to all private repositories and synced Hermes permissions.</p>

      <div class="modal-cta-wrap">
        <a id="jarvisHubDirectLogin" href="/api/auth/telegram/native" class="btn-explore btn-modal-cta">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/>
          </svg>
          <span>Sign In via Jarvis Hub (Telegram)</span>
        </a>
      </div>

      <div class="modal-divider">
        <div class="modal-divider-line"></div>
        <span class="modal-divider-label">or sign in here</span>
        <div class="modal-divider-line"></div>
      </div>

      <div class="widget-container" id="telegramWidgetWrap"></div>

      <div class="modal-footnote">
        Synced with Hermes Agent Hub · Role: Owner / Operator / Member
      </div>
    </div>
  </div>

  <main>
    <section class="hero">
      <div class="hero-badge">⚡ Autonomous Code Architecture Intelligence</div>
      <h1>AetherCode Wiki</h1>
      <p>Deep autonomous code architecture mapping, claims grounding, interactive Mermaid topologies, and graph navigation powered by OmniRoute &amp; local PostgreSQL 18 vector acceleration.</p>

      <form id="searchForm" class="search-card" action="javascript:void(0);">
        <div class="search-input-wrap">
          <svg class="search-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
          </svg>
          <input type="text" id="repoInput" class="search-input" placeholder="e.g. FaserF/ShieldDNS, FaserF/hassio-addons..." autocomplete="off" aria-label="GitHub repository path" />
        </div>
        <button type="submit" id="submitBtn" class="btn-explore">
          <span>Explore Wiki</span>
          <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/>
          </svg>
        </button>
      </form>

      <div class="whitelist-chips" id="quickJumpChips">
        <span>Quick jump:</span>
        <button type="button" class="chip" onclick="quickNav('FaserF/ShieldDNS')">FaserF/ShieldDNS</button>
      </div>
    </section>

    <section class="content-section">
      <div class="section-title-wrap">
        <div class="section-title">
          <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"/>
          </svg>
          <span>Indexed Repositories</span>
        </div>
      </div>
      <div class="grid" id="repoGrid">
        <div class="grid-placeholder">Loading repository architecture index...</div>
      </div>
    </section>
  </main>

  <script>
${THEME_CYCLE_SCRIPT}
${INDEX_SCRIPT}
  </script>
</body>
</html>`;
