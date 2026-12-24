export const VISUALIZER_STYLES = `    .gen-banner {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 14px 24px;
      background: linear-gradient(180deg, rgba(24, 32, 47, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%);
      border-bottom: 1px solid rgba(56, 189, 248, 0.25);
      box-shadow: 0 4px 20px -2px rgba(0, 0, 0, 0.5);
      font-size: 13px;
    }
    .gen-banner-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    .gen-banner-title {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 600;
      color: #f1f5f9;
    }
    .gen-spinner {
      width: 14px;
      height: 14px;
      border: 2px solid rgba(56, 189, 248, 0.2);
      border-top-color: #38bdf8;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .gen-stats {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 12px;
      color: #94a3b8;
    }
    .gen-stats strong {
      color: #38bdf8;
      font-weight: 600;
    }
    .gen-progress-bar-bg {
      width: 100%;
      height: 6px;
      background: rgba(255, 255, 255, 0.08);
      border-radius: 100px;
      overflow: hidden;
      position: relative;
    }
    .gen-progress-bar-fill {
      height: 100%;
      background: linear-gradient(90deg, #38bdf8, #818cf8, #34d399);
      width: 0%;
      border-radius: 100px;
      transition: width 0.4s ease;
    }
    .gen-steps-track {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow-x: auto;
      padding-top: 4px;
    }
    .gen-step-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 100px;
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
      background: rgba(255, 255, 255, 0.04);
      color: #64748b;
      border: 1px solid rgba(255, 255, 255, 0.06);
    }
    .gen-step-pill.completed {
      background: rgba(16, 185, 129, 0.1);
      color: #34d399;
      border-color: rgba(16, 185, 129, 0.25);
    }
    .gen-step-pill.active {
      background: rgba(56, 189, 248, 0.15);
      color: #38bdf8;
      border-color: rgba(56, 189, 248, 0.4);
      font-weight: 600;
    }
    .gen-btn {
      background: #38bdf8;
      color: #030712;
      border: none;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 700;
      border-radius: 8px;
      cursor: pointer;
      transition: all 0.2s;
    }
    .gen-btn:hover { background: #7dd3fc; }

    /* Google CodeWiki Enterprise Design System Overrides */
    :root {
      --font-brand: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-code: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      --cw-blue: #38bdf8;
      --cw-blue-glow: rgba(56, 189, 248, 0.25);
      --cw-surface-0: #060912;
      --cw-surface-1: #0a0f1d;
      --cw-surface-2: #111827;
      --cw-surface-3: #1f2937;
      --cw-border: rgba(255, 255, 255, 0.08);
      --cw-border-hover: rgba(56, 189, 248, 0.4);
    }
    body {
      font-family: var(--font-brand) !important;
      background: var(--cw-surface-0) !important;
      color: #f1f5f9 !important;
    }
    .topbar {
      height: 60px;
      background: rgba(10, 15, 29, 0.85) !important;
      backdrop-filter: blur(16px) !important;
      border-bottom: 1px solid var(--cw-border) !important;
      padding: 0 24px !important;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .brand-logo-icon {
      width: 28px;
      height: 28px;
      background: linear-gradient(135deg, #38bdf8 0%, #6366f1 100%);
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: white;
      font-weight: 800;
      font-size: 15px;
      box-shadow: 0 0 16px var(--cw-blue-glow);
    }
    .cw-breadcrumbs {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
      color: #94a3b8;
    }
    .cw-breadcrumbs a {
      color: #94a3b8;
      text-decoration: none;
      transition: color 0.15s ease;
    }
    .cw-breadcrumbs a:hover {
      color: #f8fafc;
    }
    .cw-sep {
      color: #475569;
      font-size: 11px;
    }
    .cw-current-repo {
      color: #38bdf8;
      font-family: var(--font-code);
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      padding: 2px 8px;
      border-radius: 6px;
    }
    .sidebar {
      background: var(--cw-surface-1) !important;
      border-right: 1px solid var(--cw-border) !important;
      width: 280px !important;
      padding: 20px 14px !important;
    }
    .sb-title {
      font-size: 11px !important;
      font-weight: 700 !important;
      letter-spacing: 0.08em !important;
      text-transform: uppercase !important;
      color: #64748b !important;
      padding: 4px 8px !important;
    }
    .nav-item {
      border-radius: 8px !important;
      padding: 8px 12px !important;
      font-size: 13px !important;
      font-weight: 500 !important;
      color: #94a3b8 !important;
      transition: all 0.15s ease !important;
      margin-bottom: 2px;
      border: 1px solid transparent !important;
    }
    .nav-item:hover {
      background: rgba(255, 255, 255, 0.04) !important;
      color: #f1f5f9 !important;
    }
    .nav-item.active {
      background: rgba(56, 189, 248, 0.12) !important;
      color: #38bdf8 !important;
      border-color: rgba(56, 189, 248, 0.3) !important;
      font-weight: 600 !important;
    }
    .detail {
      background: var(--cw-surface-0) !important;
      padding: 44px 56px !important;
      max-width: 1000px;
    }
    .detail h1.doc-title {
      font-size: 32px !important;
      font-weight: 800 !important;
      letter-spacing: -0.02em !important;
      color: #f8fafc !important;
      margin-top: 8px !important;
      margin-bottom: 16px !important;
      line-height: 1.2 !important;
    }
    .eyebrow {
      font-family: var(--font-code);
      font-size: 11px !important;
      font-weight: 700 !important;
      letter-spacing: 0.08em !important;
      text-transform: uppercase !important;
      color: #38bdf8 !important;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.2);
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
    }
    .md {
      font-size: 15px !important;
      line-height: 1.75 !important;
      color: #cbd5e1 !important;
    }
    .md h2 {
      font-size: 22px !important;
      font-weight: 700 !important;
      color: #f1f5f9 !important;
      margin-top: 36px !important;
      margin-bottom: 16px !important;
      letter-spacing: -0.01em !important;
      border-bottom: 1px solid var(--cw-border);
      padding-bottom: 8px;
    }
    .md h3 {
      font-size: 17px !important;
      font-weight: 600 !important;
      color: #e2e8f0 !important;
      margin-top: 24px !important;
      margin-bottom: 12px !important;
    }
    .md pre {
      background: #0b1120 !important;
      border: 1px solid rgba(255, 255, 255, 0.1) !important;
      border-radius: 12px !important;
      padding: 16px !important;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4) !important;
      position: relative;
    }
    .md code {
      font-family: var(--font-code) !important;
      font-size: 13px !important;
    }
    .md p code, .md li code {
      background: rgba(255, 255, 255, 0.08) !important;
      color: #38bdf8 !important;
      padding: 2px 6px !important;
      border-radius: 6px !important;
      border: 1px solid rgba(255, 255, 255, 0.05);
    }
    .md table {
      width: 100%;
      border-collapse: collapse;
      margin: 24px 0;
      font-size: 14px;
    }
    .md th {
      background: var(--cw-surface-2);
      border: 1px solid var(--cw-border);
      padding: 10px 14px;
      text-align: left;
      font-weight: 700;
      color: #f1f5f9;
    }
    .md td {
      border: 1px solid var(--cw-border);
      padding: 10px 14px;
      color: #cbd5e1;
    }
    .md tr:nth-child(even) {
      background: rgba(255, 255, 255, 0.02);
    }
    .md .mermaid {
      background: #090e1a !important;
      border: 1px solid rgba(56, 189, 248, 0.25) !important;
      border-radius: 14px !important;
      padding: 20px !important;
      margin: 24px 0 !important;
      box-shadow: 0 8px 30px rgba(0, 0, 0, 0.5) !important;
    }
    .copy-code-btn {
      position: absolute;
      top: 8px;
      right: 8px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #94a3b8;
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 11px;
      cursor: pointer;
      font-family: var(--font-brand);
      transition: all 0.15s ease;
    }
    .copy-code-btn:hover {
      background: rgba(255, 255, 255, 0.15);
      color: #f8fafc;
    }`;
