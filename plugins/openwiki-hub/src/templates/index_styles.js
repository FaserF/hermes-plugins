export const INDEX_STYLES = `    :root {
      --font-sans: var(--faserf-font-sans);
      --font-mono: var(--faserf-font-mono);
      --surface-1: var(--faserf-bg);
      --surface-2: var(--faserf-surface);
      --surface-3: var(--faserf-surface-2);
      --border-subtle: var(--faserf-border);
      --border-focus: var(--faserf-focus-ring);
      --text-primary: var(--faserf-text);
      --text-secondary: var(--faserf-text-muted);
      --text-tertiary: var(--faserf-text-subtle);
    }
    body {
      font-family: var(--faserf-font-sans);
      background: radial-gradient(circle at 50% 0%, var(--faserf-accent-soft) 0%, var(--faserf-bg) 52%, var(--faserf-bg) 100%);
      color: var(--faserf-text);
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      overflow-x: clip;
      overflow-y: auto;
    }
    .nav {
      min-height: 64px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--faserf-space-sm);
      padding: var(--faserf-space-xs) max(var(--faserf-space-md), env(safe-area-inset-right, 0px)) var(--faserf-space-xs) max(var(--faserf-space-md), env(safe-area-inset-left, 0px));
      border-bottom: 1px solid var(--faserf-glass-border);
      background: var(--faserf-glass-bg);
      backdrop-filter: blur(12px);
      position: sticky;
      top: 0;
      z-index: 50;
    }
    @media (min-width: 768px) {
      .nav { padding: 0 var(--faserf-space-xl); }
    }
    .brand-wrap {
      display: flex;
      align-items: center;
      gap: var(--faserf-space-sm);
      text-decoration: none;
      color: inherit;
      min-height: 44px;
      min-width: 0;
    }
    .brand-logo {
      width: 30px;
      height: 30px;
      flex-shrink: 0;
      background: linear-gradient(135deg, var(--faserf-accent-400) 0%, var(--faserf-accent-600) 100%);
      border-radius: var(--faserf-radius-xs);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--faserf-on-accent);
      font-weight: 800;
      font-size: 16px;
      box-shadow: 0 0 20px var(--faserf-accent-soft);
    }
    .brand-name {
      font-weight: 700;
      font-size: 17px;
      letter-spacing: -0.02em;
      display: flex;
      align-items: center;
      gap: var(--faserf-space-xs);
      white-space: nowrap;
    }
    .brand-pill {
      display: none;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: var(--faserf-radius-full);
      background: var(--faserf-accent-soft);
      color: var(--faserf-accent-text);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 28%, transparent);
    }
    @media (min-width: 768px) {
      .brand-pill { display: inline-flex; }
    }
    .auth-wrap {
      display: flex;
      align-items: center;
      gap: var(--faserf-space-xs);
      flex-shrink: 0;
    }
    .auth-badge {
      display: none;
      align-items: center;
      gap: var(--faserf-space-xs);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: var(--faserf-radius-full);
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      color: var(--faserf-text-muted);
      cursor: default;
      white-space: nowrap;
    }
    @media (min-width: 640px) {
      .auth-badge { display: inline-flex; }
    }
    .auth-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--faserf-text-subtle);
      flex-shrink: 0;
    }
    .auth-dot.online {
      background: var(--faserf-ok);
      box-shadow: 0 0 10px var(--faserf-ok-soft);
    }
    .theme-toggle-btn {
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
      transition: background var(--faserf-duration-fast), border-color var(--faserf-duration-fast);
    }
    .theme-toggle-btn:hover {
      background: var(--faserf-surface-2);
      border-color: var(--faserf-border-strong);
    }
    .btn-login {
      display: inline-flex;
      align-items: center;
      gap: var(--faserf-space-xs);
      min-height: 44px;
      background: var(--faserf-accent-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 35%, transparent);
      color: var(--faserf-accent-text);
      font-size: 13px;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: var(--faserf-radius-full);
      cursor: pointer;
      transition: background var(--faserf-duration-fast), border-color var(--faserf-duration-fast);
      text-decoration: none;
      white-space: nowrap;
    }
    .btn-login:hover {
      background: var(--faserf-accent);
      border-color: var(--faserf-accent);
      color: var(--faserf-on-accent);
    }
    .btn-login-full { display: none; }
    .btn-login-short { display: inline; }
    @media (min-width: 640px) {
      .btn-login-full { display: inline; }
      .btn-login-short { display: none; }
    }
    .btn-logout {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      background: transparent;
      border: none;
      color: var(--faserf-text-subtle);
      font-size: 12px;
      cursor: pointer;
      padding: 4px 10px;
      border-radius: var(--faserf-radius-xs);
      text-decoration: none;
      transition: color var(--faserf-duration-xs);
    }
    .btn-logout:hover { color: var(--faserf-err); }
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: var(--faserf-overlay);
      backdrop-filter: blur(8px);
      z-index: 100;
      align-items: center;
      justify-content: center;
      padding: var(--faserf-space-md);
    }
    .modal-backdrop.open { display: flex; }
    .modal-box {
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-xl);
      padding: var(--faserf-space-xl) var(--faserf-space-lg);
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: var(--faserf-shadow-4);
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 10px;
      right: 10px;
      min-width: 44px;
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: none;
      border: none;
      color: var(--faserf-text-muted);
      font-size: 22px;
      cursor: pointer;
      border-radius: var(--faserf-radius-sm);
    }
    .modal-close:hover {
      background: var(--faserf-surface-2);
      color: var(--faserf-text);
    }
    .modal-icon {
      width: 52px;
      height: 52px;
      border-radius: var(--faserf-radius-md);
      background: var(--faserf-accent-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 28%, transparent);
      color: var(--faserf-accent-text);
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto var(--faserf-space-md);
    }
    .modal-box h2 { font-size: 20px; font-weight: 700; margin-bottom: var(--faserf-space-xs); }
    .modal-box p { font-size: 13px; color: var(--faserf-text-muted); margin-bottom: var(--faserf-space-lg); line-height: 1.5; }
    .modal-cta-wrap { margin-bottom: var(--faserf-space-md); }
    .btn-modal-cta { width: 100%; justify-content: center; text-decoration: none; font-size: 14px; }
    .modal-divider { display: flex; align-items: center; gap: var(--faserf-space-sm); margin-bottom: var(--faserf-space-md); }
    .modal-divider-line { flex: 1; height: 1px; background: var(--faserf-border); }
    .modal-divider-label { font-size: 11px; color: var(--faserf-text-subtle); text-transform: uppercase; }
    .modal-footnote { font-size: 11px; color: var(--faserf-text-subtle); line-height: 1.4; }
    .widget-container { display: flex; flex-direction: column; align-items: center; min-height: 48px; margin-bottom: var(--faserf-space-md); }
    .hero {
      max-width: 980px;
      width: 100%;
      margin: clamp(32px, 8vw, 80px) auto var(--faserf-space-xl);
      text-align: center;
      padding: 0 var(--faserf-space-md);
    }
    .hero-badge {
      display: inline-flex;
      align-items: center;
      gap: var(--faserf-space-xs);
      padding: 6px 14px;
      background: var(--faserf-accent-soft);
      border: 1px solid color-mix(in oklch, var(--faserf-accent) 26%, transparent);
      border-radius: var(--faserf-radius-full);
      font-size: 12px;
      color: var(--faserf-accent-text);
      margin-bottom: var(--faserf-space-lg);
      font-weight: 500;
    }
    .hero h1 {
      font-size: clamp(32px, 6vw, 56px);
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.12;
      margin-bottom: var(--faserf-space-md);
      color: var(--faserf-text);
    }
    .hero p {
      font-size: clamp(15px, 2vw, 17px);
      color: var(--faserf-text-muted);
      max-width: 680px;
      margin: 0 auto var(--faserf-space-xl);
      line-height: 1.6;
    }
    .search-card {
      max-width: 680px;
      margin: 0 auto;
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-lg);
      padding: var(--faserf-space-xs);
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: var(--faserf-space-xs);
      box-shadow: var(--faserf-shadow-3);
      transition: border-color var(--faserf-duration-fast), box-shadow var(--faserf-duration-fast);
    }
    @media (min-width: 640px) {
      .search-card { flex-direction: row; align-items: center; }
    }
    .search-card:focus-within {
      border-color: var(--faserf-focus-ring);
      box-shadow: var(--faserf-shadow-3), 0 0 0 2px var(--faserf-accent-soft);
    }
    .search-input-wrap { flex: 1; display: flex; align-items: center; gap: var(--faserf-space-sm); padding-left: 12px; min-width: 0; }
    .search-icon { color: var(--faserf-text-subtle); width: 20px; height: 20px; flex-shrink: 0; }
    .search-input {
      width: 100%;
      min-height: 44px;
      border: none;
      background: transparent;
      font-family: inherit;
      font-size: 16px;
      color: var(--faserf-text);
      outline: none;
      padding: 8px 0;
    }
    .search-input::placeholder { color: var(--faserf-text-subtle); }
    .btn-explore {
      min-height: 44px;
      background: var(--faserf-accent);
      color: var(--faserf-on-accent);
      border: none;
      font-family: inherit;
      font-weight: 700;
      font-size: 15px;
      padding: 12px 24px;
      border-radius: var(--faserf-radius-md);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--faserf-space-xs);
      transition: background var(--faserf-duration-fast), transform var(--faserf-duration-fast), box-shadow var(--faserf-duration-fast);
      white-space: nowrap;
    }
    .btn-explore:hover {
      background: var(--faserf-accent-hover);
      transform: translateY(-1px);
      box-shadow: 0 8px 24px var(--faserf-accent-soft);
    }
    .whitelist-chips {
      margin-top: var(--faserf-space-lg);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      align-items: center;
      gap: var(--faserf-space-xs);
      font-size: 13px;
      color: var(--faserf-text-subtle);
    }
    .chip {
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      background: var(--faserf-surface-2);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-full);
      padding: 6px 14px;
      color: var(--faserf-text-muted);
      cursor: pointer;
      transition: background var(--faserf-duration-xs), border-color var(--faserf-duration-xs), color var(--faserf-duration-xs);
      font-family: var(--faserf-font-mono);
      font-size: 12px;
    }
    .chip:hover {
      background: var(--faserf-accent-soft);
      border-color: var(--faserf-accent);
      color: var(--faserf-accent-text);
    }
    .content-section {
      max-width: 1080px;
      width: 100%;
      margin: var(--faserf-space-2xl) auto;
      padding: 0 var(--faserf-space-md) max(var(--faserf-space-xl), env(safe-area-inset-bottom, 0px));
    }
    .section-title-wrap { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--faserf-space-lg); }
    .section-title { font-size: 18px; font-weight: 700; letter-spacing: -0.01em; display: flex; align-items: center; gap: var(--faserf-space-sm); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: var(--faserf-space-md); }
    .grid-placeholder {
      color: var(--faserf-text-subtle);
      font-size: 14px;
      grid-column: 1 / -1;
      padding: var(--faserf-space-lg);
      text-align: center;
      background: var(--faserf-surface);
      border-radius: var(--faserf-radius-md);
      border: 1px dashed var(--faserf-border);
    }
    .repo-card {
      background: var(--faserf-surface);
      border: 1px solid var(--faserf-border);
      border-radius: var(--faserf-radius-lg);
      padding: var(--faserf-space-lg);
      text-decoration: none;
      color: inherit;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      transition: border-color var(--faserf-duration-fast), transform var(--faserf-duration-fast), box-shadow var(--faserf-duration-fast);
      position: relative;
      overflow: hidden;
    }
    .repo-card:hover { border-color: var(--faserf-accent); transform: translateY(-2px); box-shadow: var(--faserf-shadow-3); }
    .repo-card::before {
      content: "";
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 2px;
      background: linear-gradient(90deg, var(--faserf-accent-400), var(--faserf-accent-600));
      opacity: 0;
      transition: opacity var(--faserf-duration-fast);
    }
    .repo-card:hover::before { opacity: 1; }
    .repo-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--faserf-space-xs); margin-bottom: var(--faserf-space-sm); }
    .repo-card-name { font-size: 16px; font-weight: 700; color: var(--faserf-text); word-break: break-word; }
    .repo-card-desc {
      font-size: 13px;
      color: var(--faserf-text-muted);
      line-height: 1.5;
      margin-bottom: var(--faserf-space-md);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .repo-card-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--faserf-space-xs);
      font-size: 12px;
      color: var(--faserf-text-subtle);
      border-top: 1px solid var(--faserf-border);
      padding-top: var(--faserf-space-sm);
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
    }`;
