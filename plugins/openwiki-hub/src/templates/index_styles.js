export const INDEX_STYLES = `    :root {
      --font-sans: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', monospace;
      --google-blue: #8ab4f8;
      --google-blue-hover: #aecbfa;
      --glow-blue: rgba(138, 180, 248, 0.15);
      --surface-1: #080c14;
      --surface-2: #0f172a;
      --surface-3: #1e293b;
      --border-subtle: rgba(255, 255, 255, 0.08);
      --border-focus: rgba(138, 180, 248, 0.5);
      --text-primary: #f8fafc;
      --text-secondary: #94a3b8;
      --text-tertiary: #64748b;
    }
    body {
      font-family: var(--font-sans);
      background: radial-gradient(circle at 50% 0%, #172554 0%, var(--surface-1) 50%, var(--surface-1) 100%);
      color: var(--text-primary);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      overflow-x: hidden;
      overflow-y: auto;
    }
    .nav {
      height: 64px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 32px;
      border-bottom: 1px solid var(--border-subtle);
      background: rgba(8, 12, 20, 0.7);
      backdrop-filter: blur(12px);
      position: sticky;
      top: 0;
      z-index: 50;
    }
    .brand-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      color: inherit;
    }
    .brand-logo {
      width: 30px;
      height: 30px;
      background: linear-gradient(135deg, #38bdf8 0%, #6366f1 100%);
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: white;
      font-weight: 800;
      font-size: 16px;
      box-shadow: 0 0 20px rgba(56, 189, 248, 0.4);
    }
    .brand-name {
      font-weight: 700;
      font-size: 17px;
      letter-spacing: -0.02em;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .brand-pill {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 100px;
      background: rgba(138, 180, 248, 0.1);
      color: var(--google-blue);
      border: 1px solid rgba(138, 180, 248, 0.2);
    }
    .auth-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .auth-badge {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: 100px;
      background: var(--surface-2);
      border: 1px solid var(--border-subtle);
      color: var(--text-secondary);
      cursor: default;
    }
    .auth-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #94a3b8;
    }
    .auth-dot.online {
      background: #10b981;
      box-shadow: 0 0 10px rgba(16, 185, 129, 0.5);
    }
    .btn-login {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(37, 99, 235, 0.15);
      border: 1px solid rgba(56, 189, 248, 0.3);
      color: var(--google-blue);
      font-size: 13px;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: 100px;
      cursor: pointer;
      transition: all 0.2s ease;
      text-decoration: none;
    }
    .btn-login:hover {
      background: rgba(37, 99, 235, 0.25);
      border-color: var(--google-blue);
      color: #fff;
    }
    .btn-logout {
      background: transparent;
      border: none;
      color: var(--text-tertiary);
      font-size: 12px;
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 6px;
      transition: color 0.15s ease;
    }
    .btn-logout:hover {
      color: #ef4444;
    }
    /* Login Modal */
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(3, 7, 18, 0.75);
      backdrop-filter: blur(8px);
      z-index: 100;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-backdrop.open {
      display: flex;
    }
    .modal-box {
      background: var(--surface-2);
      border: 1px solid var(--border-subtle);
      border-radius: 20px;
      padding: 32px;
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: 0 25px 60px -15px rgba(0,0,0,0.8);
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 16px;
      right: 16px;
      background: none;
      border: none;
      color: var(--text-secondary);
      font-size: 20px;
      cursor: pointer;
    }
    .modal-icon {
      width: 52px;
      height: 52px;
      border-radius: 16px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      color: var(--google-blue);
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 16px;
    }
    .modal-box h2 {
      font-size: 20px;
      font-weight: 700;
      margin-bottom: 8px;
    }
    .modal-box p {
      font-size: 13px;
      color: var(--text-secondary);
      margin-bottom: 24px;
      line-height: 1.5;
    }
    .widget-container {
      display: flex;
      justify-content: center;
      min-height: 48px;
      margin-bottom: 16px;
    }
    .hero {
      max-width: 980px;
      margin: 80px auto 40px;
      text-align: center;
      padding: 0 24px;
    }
    .hero-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 16px;
      background: rgba(138, 180, 248, 0.08);
      border: 1px solid rgba(138, 180, 248, 0.2);
      border-radius: 100px;
      font-size: 13px;
      color: var(--google-blue);
      margin-bottom: 24px;
      font-weight: 500;
    }
    .hero h1 {
      font-size: clamp(36px, 5vw, 56px);
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.15;
      margin-bottom: 20px;
      background: linear-gradient(180deg, #ffffff 0%, #cbd5e1 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .hero p {
      font-size: 17px;
      color: var(--text-secondary);
      max-width: 680px;
      margin: 0 auto 40px;
      line-height: 1.6;
    }
    .search-card {
      max-width: 680px;
      margin: 0 auto;
      background: var(--surface-2);
      border: 1px solid var(--border-subtle);
      border-radius: 16px;
      padding: 8px;
      display: flex;
      align-items: center;
      gap: 8px;
      box-shadow: 0 16px 40px -10px rgba(0,0,0,0.5), 0 0 0 1px var(--border-subtle);
      transition: all 0.25s ease;
    }
    .search-card:focus-within {
      border-color: var(--border-focus);
      box-shadow: 0 20px 50px -10px var(--glow-blue), 0 0 0 2px var(--border-focus);
    }
    .search-input-wrap {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 12px;
      padding-left: 14px;
    }
    .search-icon {
      color: var(--text-tertiary);
      width: 20px;
      height: 20px;
      flex-shrink: 0;
    }
    .search-input {
      width: 100%;
      border: none;
      background: transparent;
      font-family: inherit;
      font-size: 16px;
      color: var(--text-primary);
      outline: none;
      padding: 12px 0;
    }
    .search-input::placeholder {
      color: var(--text-tertiary);
    }
    .btn-explore {
      background: linear-gradient(135deg, #38bdf8 0%, #2563eb 100%);
      color: white;
      border: none;
      font-family: inherit;
      font-weight: 700;
      font-size: 15px;
      padding: 12px 28px;
      border-radius: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 8px;
      transition: all 0.2s ease;
      white-space: nowrap;
    }
    .btn-explore:hover {
      opacity: 0.95;
      transform: translateY(-1px);
      box-shadow: 0 8px 24px rgba(37, 99, 235, 0.4);
    }
    .whitelist-chips {
      margin-top: 24px;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--text-tertiary);
    }
    .chip {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--border-subtle);
      border-radius: 100px;
      padding: 4px 12px;
      color: var(--text-secondary);
      cursor: pointer;
      transition: all 0.15s ease;
      font-family: var(--font-mono);
      font-size: 12px;
    }
    .chip:hover {
      background: rgba(138, 180, 248, 0.1);
      border-color: var(--google-blue);
      color: var(--google-blue);
    }
    .content-section {
      max-width: 1080px;
      margin: 60px auto;
      padding: 0 24px;
    }
    .section-title-wrap {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 24px;
    }
    .section-title {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.01em;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
      gap: 20px;
    }
    .repo-card {
      background: var(--surface-2);
      border: 1px solid var(--border-subtle);
      border-radius: 16px;
      padding: 20px;
      text-decoration: none;
      color: inherit;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      transition: all 0.2s ease;
      position: relative;
      overflow: hidden;
    }
    .repo-card:hover {
      border-color: rgba(138, 180, 248, 0.4);
      transform: translateY(-3px);
      box-shadow: 0 12px 30px -8px rgba(0,0,0,0.4);
    }
    .repo-card::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 2px;
      background: linear-gradient(90deg, #38bdf8, #6366f1);
      opacity: 0;
      transition: opacity 0.2s ease;
    }
    .repo-card:hover::before {
      opacity: 1;
    }
    .repo-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .repo-card-name {
      font-size: 16px;
      font-weight: 700;
      color: var(--text-primary);
      display: flex;
      align-items: center;
      gap: 8px;
      word-break: break-all;
    }
    .repo-card-desc {
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.5;
      margin-bottom: 16px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .repo-card-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-tertiary);
      border-top: 1px solid rgba(255,255,255,0.04);
      padding-top: 12px;
    }`;
