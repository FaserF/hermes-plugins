import { THEME_INIT_SCRIPT, THEME_CYCLE_SCRIPT } from "./theme_helper.js";

export function getAccessRestrictedHtml(owner, name, reqHost = "") {
  const redirectTarget = encodeURIComponent((reqHost ? `https://${reqHost}` : "") + `/github.com/${owner}/${name}`);
  return `<!doctype html>
<html lang="en" data-faserf-theme="dark" data-faserf-eco="app">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Access Restricted · AetherCode Wiki</title>
  <script>${THEME_INIT_SCRIPT}</script>
  <link rel="stylesheet" href="/assets/faserf-tokens.css" />
  <link rel="stylesheet" href="/assets/faserf-themes.css" />
  <link rel="stylesheet" href="/assets/faserf-base.css" />
  <link rel="stylesheet" href="/assets/faserf-ui-core.css" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: var(--faserf-font-sans);
      background: radial-gradient(circle at 20% 0%, var(--faserf-accent-soft) 0%, var(--faserf-bg) 55%, var(--faserf-bg) 100%);
      color: var(--faserf-text);
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding:
        calc(16px + env(safe-area-inset-top, 0px))
        calc(16px + env(safe-area-inset-right, 0px))
        calc(16px + env(safe-area-inset-bottom, 0px))
        calc(16px + env(safe-area-inset-left, 0px));
    }
    .theme-corner {
      position: fixed;
      top: calc(12px + env(safe-area-inset-top, 0px));
      right: calc(12px + env(safe-area-inset-right, 0px));
      min-width: 44px;
      min-height: 44px;
      border-radius: var(--faserf-radius-sm);
      border: 1px solid var(--faserf-border);
      background: var(--faserf-surface);
      color: var(--faserf-text);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }
    .theme-corner:hover {
      background: var(--faserf-surface-2);
      border-color: var(--faserf-border-strong);
    }
    .card {
      max-width: 480px;
      width: 100%;
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-xl);
      padding: 28px 20px;
      box-shadow: var(--faserf-shadow-4);
      text-align: center;
      position: relative;
      overflow: hidden;
    }
    @media (min-width: 640px) {
      .card { padding: 36px 32px; }
    }
    .card::before {
      content: "";
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 3px;
      background: linear-gradient(90deg, var(--faserf-err), var(--faserf-warn), var(--faserf-accent));
    }
    .icon-wrap {
      width: 68px;
      height: 68px;
      border-radius: var(--faserf-radius-lg);
      background: var(--faserf-err-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-err) 30%, transparent);
      color: var(--faserf-err);
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto var(--faserf-space-lg);
      box-shadow: 0 10px 30px -5px var(--faserf-err-soft);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--faserf-err-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-err) 28%, transparent);
      padding: 4px 12px;
      border-radius: var(--faserf-radius-full);
      font-size: 12px;
      font-weight: 600;
      color: var(--faserf-err);
      margin-bottom: var(--faserf-space-md);
    }
    h1 {
      font-size: 26px;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin-bottom: var(--faserf-space-sm);
      color: var(--faserf-text);
    }
    p {
      color: var(--faserf-text-muted);
      font-size: 15px;
      line-height: 1.6;
      margin-bottom: var(--faserf-space-lg);
    }
    .repo-pill {
      font-family: var(--faserf-font-mono);
      background: var(--faserf-surface-2);
      border: 1px solid var(--faserf-border);
      padding: 3px 10px;
      border-radius: var(--faserf-radius-xs);
      color: var(--faserf-accent-text);
      font-weight: 500;
      word-break: break-all;
    }
    .btn-group {
      display: flex;
      flex-direction: column;
      gap: var(--faserf-space-sm);
    }
    .btn-primary {
      background: var(--faserf-accent);
      color: var(--faserf-on-accent);
      text-decoration: none;
      font-weight: 700;
      font-size: 14px;
      min-height: 48px;
      padding: 12px 20px;
      border-radius: var(--faserf-radius-md);
      transition: background var(--faserf-duration-fast), transform var(--faserf-duration-fast);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--faserf-space-xs);
      box-shadow: 0 8px 25px var(--faserf-accent-soft);
    }
    .btn-primary:hover {
      background: var(--faserf-accent-hover);
      transform: translateY(-1px);
    }
    .btn-primary:focus-visible,
    .btn-secondary:focus-visible,
    .theme-corner:focus-visible,
    .wl-chip:focus-visible {
      outline: 2px solid var(--faserf-focus-ring);
      outline-offset: 2px;
    }
    .btn-secondary {
      background: var(--faserf-surface-2);
      color: var(--faserf-text);
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      min-height: 48px;
      padding: 12px 20px;
      border-radius: var(--faserf-radius-md);
      border: 1px solid var(--faserf-border-strong);
      transition: background var(--faserf-duration-fast), border-color var(--faserf-duration-fast);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--faserf-space-xs);
    }
    .btn-secondary:hover {
      background: var(--faserf-surface-3);
      border-color: var(--faserf-accent);
    }
    .whitelist-section {
      margin-top: var(--faserf-space-xl);
      padding-top: var(--faserf-space-lg);
      border-top: 1px solid var(--faserf-border);
      text-align: left;
    }
    .whitelist-label {
      font-size: 12px;
      font-weight: 700;
      color: var(--faserf-text-subtle);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: var(--faserf-space-sm);
    }
    .whitelist-chips {
      display: flex;
      flex-wrap: wrap;
      gap: var(--faserf-space-xs);
    }
    .wl-chip {
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      background: var(--faserf-surface-2);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-xs);
      padding: 6px 12px;
      font-family: var(--faserf-font-mono);
      font-size: 12px;
      color: var(--faserf-text-muted);
      text-decoration: none;
      transition: border-color var(--faserf-duration-xs), color var(--faserf-duration-xs), background var(--faserf-duration-xs);
    }
    .wl-chip:hover {
      border-color: var(--faserf-accent);
      color: var(--faserf-accent-text);
      background: var(--faserf-accent-soft);
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
    }
  </style>
</head>
<body>
  <button type="button" id="themeToggle" class="theme-corner" onclick="cycleOpenWikiTheme()" aria-label="Switch theme (dark, oled, light)" title="Switch theme">◐</button>
  <main class="card">
    <div class="icon-wrap" aria-hidden="true">
      <svg width="32" height="32" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
      </svg>
    </div>
    <div class="badge">Guest Access Policy</div>
    <h1>Access Restricted</h1>
    <p>The repository <span class="repo-pill">${owner}/${name}</span> requires authentication to map and view architecture wikis.</p>

    <div class="btn-group">
      <a href="/api/auth/oidc/telegram/login?redirect=${redirectTarget}" class="btn-primary">
        <span>Continue with Telegram SSO</span>
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
      </a>
      <a href="/api/auth/oidc/ha/login?redirect=${redirectTarget}" class="btn-secondary">
        <span>Continue with Home Assistant SSO</span>
      </a>
      <a href="/" class="btn-secondary">
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
        <span>Back to Public Architecture Explorer</span>
      </a>
    </div>

    <div class="whitelist-section">
      <div class="whitelist-label">Whitelisted Public Accounts</div>
      <div class="whitelist-chips">
        <a class="wl-chip" href="/github.com/FaserF/ShieldDNS">FaserF/*</a>
        <a class="wl-chip" href="/">muenchnerfurs/*</a>
        <a class="wl-chip" href="/">ph0b0s101/*</a>
        <a class="wl-chip" href="/">Eidolf/*</a>
        <a class="wl-chip" href="/">knorr3/*</a>
        <a class="wl-chip" href="/">adrianknorr/*</a>
      </div>
    </div>
  </main>
  <script>${THEME_CYCLE_SCRIPT}</script>
</body>
</html>`;
}
