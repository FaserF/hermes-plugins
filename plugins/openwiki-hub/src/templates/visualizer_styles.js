export const VISUALIZER_STYLES = `    :root {
      --font-brand: var(--faserf-font-sans);
      --font-code: var(--faserf-font-mono);
      --cw-blue: var(--faserf-accent);
      --cw-blue-glow: var(--faserf-accent-soft);
      --cw-surface-0: var(--faserf-bg);
      --cw-surface-1: var(--faserf-surface);
      --cw-surface-2: var(--faserf-surface-2);
      --cw-surface-3: var(--faserf-surface-3);
      --cw-border: var(--faserf-border);
      --cw-border-hover: var(--faserf-border-strong);
    }
    body {
      font-family: var(--faserf-font-sans) !important;
      background: var(--faserf-bg) !important;
      color: var(--faserf-text) !important;
      margin: 0;
      min-height: 100dvh;
      overflow-x: clip;
    }
    .gen-banner {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: var(--faserf-space-sm) var(--faserf-space-md);
      background: var(--faserf-surface);
      border-bottom: 1px solid var(--faserf-accent);
      box-shadow: var(--faserf-shadow-3);
      font-size: 13px;
    }
    .gen-banner-top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
    .gen-banner-title { display: flex; align-items: center; gap: 10px; font-weight: 600; color: var(--faserf-text); }
    .gen-spinner {
      width: 14px; height: 14px;
      border: 2px solid var(--faserf-accent-soft);
      border-top-color: var(--faserf-accent);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .gen-stats { display: flex; align-items: center; gap: 16px; font-size: 12px; color: var(--faserf-text-muted); }
    .gen-stats strong { color: var(--faserf-accent-text); font-weight: 600; }
    .gen-progress-bar-bg { width: 100%; height: 6px; background: var(--faserf-surface-2); border-radius: var(--faserf-radius-full); overflow: hidden; }
    .gen-progress-bar-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--faserf-accent-400), var(--faserf-accent-600), var(--faserf-ok));
      width: 0%;
      border-radius: var(--faserf-radius-full);
      transition: width 0.4s ease;
    }
    .gen-steps-track { display: flex; align-items: center; gap: 8px; overflow-x: auto; padding-top: 4px; }
    .gen-step-pill {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 10px; border-radius: var(--faserf-radius-full);
      font-size: 11px; font-weight: 500; white-space: nowrap;
      background: var(--faserf-surface-2); color: var(--faserf-text-subtle);
      border: 1px solid var(--faserf-border);
    }
    .gen-step-pill.completed { background: var(--faserf-ok-soft); color: var(--faserf-ok); border-color: color-mix(in oklch, var(--faserf-ok) 30%, transparent); }
    .gen-step-pill.active { background: var(--faserf-accent-soft); color: var(--faserf-accent-text); border-color: color-mix(in oklch, var(--faserf-accent) 40%, transparent); font-weight: 600; }
    .gen-btn {
      min-height: 44px;
      align-items: center;
      background: var(--faserf-accent);
      color: var(--faserf-on-accent);
      border: none;
      padding: 8px 14px;
      font-size: 12px; font-weight: 700;
      border-radius: var(--faserf-radius-xs);
      cursor: pointer;
      transition: background var(--faserf-duration-fast);
    }
    .gen-btn:hover { background: var(--faserf-accent-hover); }
    .topbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--faserf-space-xs);
      min-height: 60px;
      background: var(--faserf-glass-bg) !important;
      backdrop-filter: blur(16px) !important;
      border-bottom: 1px solid var(--faserf-glass-border) !important;
      padding: var(--faserf-space-xs) var(--faserf-space-md) !important;
    }
    .brand { display: flex; align-items: center; gap: var(--faserf-space-xs); min-width: 0; }
    .brand-home-link { color: inherit; text-decoration: none; display: flex; align-items: center; gap: 10px; min-height: 44px; }
    .brand-wordmark { font-weight: 800; font-size: 16px; letter-spacing: -0.02em; }
    .brand-logo-icon {
      width: 28px; height: 28px; flex-shrink: 0;
      background: linear-gradient(135deg, var(--faserf-accent-400) 0%, var(--faserf-accent-600) 100%);
      border-radius: var(--faserf-radius-xs);
      display: flex; align-items: center; justify-content: center;
      color: var(--faserf-on-accent); font-weight: 800; font-size: 15px;
      box-shadow: 0 0 16px var(--faserf-accent-soft);
    }
    .divider { width: 1px; height: 20px; background: var(--faserf-border); display: none; }
    .cw-breadcrumbs { display: none; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--faserf-text-muted); min-width: 0; }
    @media (min-width: 768px) { .divider, .cw-breadcrumbs { display: flex; } }
    .cw-breadcrumbs a { color: var(--faserf-text-muted); text-decoration: none; transition: color var(--faserf-duration-xs); }
    .cw-breadcrumbs a:hover { color: var(--faserf-text); }
    .cw-sep { color: var(--faserf-text-subtle); font-size: 11px; }
    .cw-current-repo {
      color: var(--faserf-accent-text);
      font-family: var(--faserf-font-mono);
      background: var(--faserf-accent-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 28%, transparent);
      padding: 2px 8px; border-radius: var(--faserf-radius-xs);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px;
    }
    .spacer { flex: 1; min-width: 0; }
    .control { display: flex; align-items: center; gap: var(--faserf-space-xs); width: 100%; order: 10; }
    @media (min-width: 900px) { .control { width: auto; order: 0; } }
    .search, .filter {
      min-height: 44px;
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      color: var(--faserf-text);
      border-radius: var(--faserf-radius-xs);
      padding: 6px 10px;
      font-size: 13px;
    }
    .search { flex: 1; min-width: 0; }
    @media (min-width: 900px) { .search { width: 190px; } }
    .live-pill {
      display: none; align-items: center; gap: 6px;
      padding: 4px 10px; border-radius: var(--faserf-radius-full);
      background: var(--faserf-ok-soft); color: var(--faserf-ok);
      font-size: 12px; font-weight: 600;
    }
    @media (min-width: 640px) { .live-pill { display: inline-flex; } }
    .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faserf-ok); }
    .icon-btn {
      min-width: 44px; min-height: 44px;
      display: inline-flex; align-items: center; justify-content: center;
      border-radius: var(--faserf-radius-xs);
      border: 1px solid var(--faserf-border);
      background: var(--faserf-surface);
      color: var(--faserf-text);
      cursor: pointer;
      transition: background var(--faserf-duration-xs), border-color var(--faserf-duration-xs);
    }
    .icon-btn:hover { background: var(--faserf-surface-2); border-color: var(--faserf-border-strong); }
    .auth-status-container { display: inline-flex; align-items: center; }
    .vis-auth-user { font-size: 12px; color: var(--faserf-accent-text); font-weight: 600; display: flex; align-items: center; gap: 6px; }
    .vis-auth-guest {
      display: inline-flex; align-items: center; min-height: 44px;
      font-size: 12px; color: var(--faserf-text-muted); text-decoration: none;
      border: 1px solid var(--faserf-border); padding: 4px 10px; border-radius: var(--faserf-radius-xs);
    }
    .vis-auth-guest:hover { border-color: var(--faserf-border-strong); color: var(--faserf-text); }
    .main { display: flex; flex-direction: column; min-height: calc(100dvh - 60px); width: 100%; }
    @media (min-width: 900px) { .main { flex-direction: row; } }
    .sidebar {
      background: var(--faserf-surface) !important;
      border-bottom: 1px solid var(--faserf-border) !important;
      width: 100% !important;
      padding: var(--faserf-space-md) !important;
    }
    @media (min-width: 900px) {
      .sidebar {
        width: 280px !important;
        flex-shrink: 0;
        border-bottom: none !important;
        border-right: 1px solid var(--faserf-border) !important;
      }
    }
    .splitter { display: none; }
    @media (min-width: 900px) { .splitter { display: block; width: 4px; cursor: col-resize; background: transparent; } }
    #graph { min-height: 220px; width: 100%; background: var(--faserf-bg); position: relative; }
    @media (min-width: 900px) { #graph { flex: 1; min-height: 0; } }
    .graph-overlay { padding: var(--faserf-space-sm) var(--faserf-space-md); color: var(--faserf-text-muted); font-size: 12px; }
    .sb-title { font-size: 11px !important; font-weight: 700 !important; letter-spacing: 0.08em !important; text-transform: uppercase !important; color: var(--faserf-text-subtle) !important; padding: 4px 8px !important; }
    .nav-item {
      border-radius: var(--faserf-radius-xs) !important; padding: 8px 12px !important;
      font-size: 13px !important; font-weight: 500 !important; color: var(--faserf-text-muted) !important;
      transition: background var(--faserf-duration-xs), color var(--faserf-duration-xs) !important;
      margin-bottom: 2px; border: 1px solid transparent !important;
    }
    .nav-item:hover { background: var(--faserf-surface-2) !important; color: var(--faserf-text) !important; }
    .nav-item.active { background: var(--faserf-accent-soft) !important; color: var(--faserf-accent-text) !important; border-color: color-mix(in oklch, var(--faserf-accent) 30%, transparent) !important; font-weight: 600 !important; }
    .detail { background: var(--faserf-bg) !important; padding: var(--faserf-space-lg) var(--faserf-space-md) !important; width: 100%; max-width: 1000px; overflow-x: auto; }
    @media (min-width: 900px) { .detail { padding: 44px 56px !important; } }
    .detail .empty { color: var(--faserf-text-muted); font-size: 14px; }
    .detail h1.doc-title { font-size: clamp(24px, 4vw, 32px) !important; font-weight: 800 !important; letter-spacing: -0.02em !important; color: var(--faserf-text) !important; margin: 8px 0 16px !important; line-height: 1.2 !important; }
    .eyebrow {
      font-family: var(--faserf-font-mono); font-size: 11px !important; font-weight: 700 !important;
      letter-spacing: 0.08em !important; text-transform: uppercase !important;
      color: var(--faserf-accent-text) !important; background: var(--faserf-accent-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 24%, transparent);
      display: inline-block; padding: 2px 8px; border-radius: var(--faserf-radius-xs);
    }
    .md { font-size: 15px !important; line-height: 1.75 !important; color: var(--faserf-text-muted) !important; }
    .md h2 { font-size: 22px !important; font-weight: 700 !important; color: var(--faserf-text) !important; margin: 36px 0 16px !important; letter-spacing: -0.01em !important; border-bottom: 1px solid var(--faserf-border); padding-bottom: 8px; }
    .md h3 { font-size: 17px !important; font-weight: 600 !important; color: var(--faserf-text) !important; margin: 24px 0 12px !important; }
    .md pre { background: var(--faserf-surface) !important; border: 1px solid var(--faserf-border) !important; border-radius: var(--faserf-radius-md) !important; padding: 16px !important; box-shadow: var(--faserf-shadow-2) !important; position: relative; overflow-x: auto; }
    .md code { font-family: var(--faserf-font-mono) !important; font-size: 13px !important; }
    .md p code, .md li code { background: var(--faserf-surface-2) !important; color: var(--faserf-accent-text) !important; padding: 2px 6px !important; border-radius: var(--faserf-radius-xs) !important; border: 1px solid var(--faserf-border); }
    .md table { width: 100%; display: block; overflow-x: auto; border-collapse: collapse; margin: 24px 0; font-size: 14px; }
    .md th { background: var(--faserf-surface-2); border: 1px solid var(--faserf-border); padding: 10px 14px; text-align: left; font-weight: 700; color: var(--faserf-text); }
    .md td { border: 1px solid var(--faserf-border); padding: 10px 14px; color: var(--faserf-text-muted); }
    .md tr:nth-child(even) { background: var(--faserf-surface); }
    .md .mermaid { background: var(--faserf-surface) !important; border: 1px solid color-mix(in oklch, var(--faserf-accent) 28%, transparent) !important; border-radius: var(--faserf-radius-md) !important; padding: 20px !important; margin: 24px 0 !important; box-shadow: var(--faserf-shadow-3) !important; overflow-x: auto; }
    .copy-code-btn {
      position: absolute; top: 8px; right: 8px; min-height: 32px;
      background: var(--faserf-surface-2); border: 1px solid var(--faserf-border-strong);
      color: var(--faserf-text-muted); border-radius: var(--faserf-radius-xs);
      padding: 3px 8px; font-size: 11px; cursor: pointer; font-family: var(--faserf-font-sans);
      transition: background var(--faserf-duration-xs), color var(--faserf-duration-xs);
    }
    .copy-code-btn:hover { background: var(--faserf-surface-3); color: var(--faserf-text); }
    .toast {
      position: fixed; bottom: 16px; right: 16px;
      background: var(--faserf-surface-2); color: var(--faserf-text);
      border: 1px solid var(--faserf-border-strong); border-radius: var(--faserf-radius-sm);
      padding: 10px 16px; box-shadow: var(--faserf-shadow-3); display: none;
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
    }`;
