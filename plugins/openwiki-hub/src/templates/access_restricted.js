export function getAccessRestrictedHtml(owner, name, reqHost = "") {
  return `<!doctype html>
<html lang="en" data-faserf-theme="dark" data-faserf-theme="dark" data-faserf-eco="app">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Access Restricted · AetherCode Wiki</title>
  <link rel="stylesheet" href="/assets/faserf-tokens.css" />
  <link rel="stylesheet" href="/assets/faserf-themes.css" />
  <link rel="stylesheet" href="/assets/faserf-base.css" />
  <style>
    :root {
      --surface-1: #060911;
      --surface-2: #0d1527;
      --surface-3: #162038;
      --border-subtle: rgba(255, 255, 255, 0.08);
      --border-accent: rgba(56, 189, 248, 0.3);
      --cyan-accent: #38bdf8;
      --blue-accent: #2563eb;
      --text-primary: #f8fafc;
      --text-secondary: #94a3b8;
      --text-tertiary: #64748b;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', -apple-system, sans-serif;
      background: radial-gradient(circle at 50% 15%, #172554 0%, var(--surface-1) 60%, var(--surface-1) 100%);
      color: var(--text-primary);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 32px 20px;
    }
    .card {
      max-width: 600px;
      width: 100%;
      background: var(--surface-2);
      border: 1px solid var(--border-subtle);
      border-radius: 24px;
      padding: 44px 36px;
      box-shadow: 0 25px 60px -15px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.03);
      text-align: center;
      position: relative;
      overflow: hidden;
    }
    .card::before {
      content: "";
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 3px;
      background: linear-gradient(90deg, #ef4444, #f59e0b, #38bdf8);
    }
    .icon-wrap {
      width: 68px;
      height: 68px;
      border-radius: 20px;
      background: linear-gradient(135deg, rgba(239, 68, 68, 0.15) 0%, rgba(245, 158, 11, 0.1) 100%);
      border: 1px solid rgba(239, 68, 68, 0.25);
      color: #f87171;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 24px;
      box-shadow: 0 10px 30px -5px rgba(239, 68, 68, 0.2);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(239, 68, 68, 0.1);
      border: 1px solid rgba(239, 68, 68, 0.25);
      padding: 4px 12px;
      border-radius: 100px;
      font-size: 12px;
      font-weight: 600;
      color: #fca5a5;
      margin-bottom: 16px;
    }
    h1 {
      font-size: 26px;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin-bottom: 12px;
      color: var(--text-primary);
    }
    p {
      color: var(--text-secondary);
      font-size: 15px;
      line-height: 1.6;
      margin-bottom: 28px;
    }
    .repo-pill {
      font-family: 'JetBrains Mono', monospace;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.12);
      padding: 3px 10px;
      border-radius: 6px;
      color: var(--cyan-accent);
      font-weight: 500;
    }
    .btn-group {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .btn-primary {
      background: linear-gradient(135deg, #38bdf8 0%, #2563eb 100%);
      color: white;
      text-decoration: none;
      font-weight: 700;
      font-size: 15px;
      padding: 14px 28px;
      border-radius: 14px;
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      box-shadow: 0 8px 25px rgba(37, 99, 235, 0.35);
    }
    .btn-primary:hover {
      opacity: 0.95;
      transform: translateY(-1px);
      box-shadow: 0 12px 30px rgba(37, 99, 235, 0.45);
    }
    .btn-secondary {
      background: var(--surface-3);
      color: var(--text-primary);
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      padding: 12px 28px;
      border-radius: 14px;
      border: 1px solid var(--border-subtle);
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.08);
      border-color: rgba(255, 255, 255, 0.2);
    }
    .whitelist-section {
      margin-top: 32px;
      padding-top: 24px;
      border-top: 1px solid var(--border-subtle);
      text-align: left;
    }
    .whitelist-label {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-tertiary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 12px;
    }
    .whitelist-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .wl-chip {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 4px 10px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 11px;
      color: var(--text-secondary);
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .wl-chip:hover {
      border-color: var(--cyan-accent);
      color: var(--cyan-accent);
      background: rgba(56, 189, 248, 0.05);
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-wrap">
      <svg width="32" height="32" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
      </svg>
    </div>
    <div class="badge">Guest Access Policy</div>
    <h1>Access Restricted</h1>
    <p>The repository <span class="repo-pill">${owner}/${name}</span> requires authentication to map and view architecture wikis.</p>
    
    <div class="btn-group">
      <a href="/api/auth/telegram/native?redirect=${encodeURIComponent((reqHost ? `https://${reqHost}` : '') + `/github.com/${owner}/${name}`)}" class="btn-primary">
        <span>Authenticate with Telegram via Jarvis Hub</span>
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
      </a>
      <a href="/" class="btn-secondary">
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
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
  </div>
</body>
</html>`;
}
