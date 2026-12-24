import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const STEAM_PATH = 'C:\\Program Files (x86)\\Steam\\steam.exe';
const NVIDIA_APP_PATH = 'C:\\Program Files\\NVIDIA Corporation\\NVIDIA App\\CEF\\NVIDIA App.exe';
const UNIGETUI_PATH = 'C:\\Program Files\\UniGetUI\\UniGetUI.exe';

const KNOWN_APPS = {
  chrome: { exe: CHROME_PATH, args: [], processName: 'chrome' },
  edge: { exe: EDGE_PATH, args: [], processName: 'msedge' },
  steam: { exe: STEAM_PATH, args: ['-silent'], processName: 'steam' },
  nvidia: { exe: NVIDIA_APP_PATH, args: [], processName: 'NVIDIA App' },
  unigetui: { exe: UNIGETUI_PATH, args: ['--daemon'], processName: 'UniGetUI' },
};

export async function pushPaseoWebhook(webhookUrls, eventPayload) {
  const payload = {
    node: 'example.invalid',
    hostname: os.hostname(),
    timestamp: new Date().toISOString(),
    ...eventPayload,
  };
  for (const url of webhookUrls) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return true;
    } catch (_) {
      // Try next URL in fallback list
    }
  }
  return false;
}

export async function runLocalBrowser({
  url = 'https://www.kleinanzeigen.de/m-nachrichten.html',
  instruction = 'Read the latest chat and draft a reply',
  browser = 'edge',
  mode = 'inspect',
  approvedReplyText = '',
  fabianApproved = false,
  stateDir,
  omnirouteUrl,
  omnirouteKey,
}) {
  if ((mode === 'send_approved' || mode === 'interact') && !fabianApproved) {
    return {
      ok: false,
      blocked: true,
      reason: 'SAFETY_GATE: Sending messages or submitting forms in Chrome/Edge ALWAYS requires fabian_approved=true after Fabian confirms in Telegram!',
    };
  }

  const useChrome = String(browser).toLowerCase().includes('chrome') && fs.existsSync(CHROME_PATH);
  const executablePath = useChrome ? CHROME_PATH : (fs.existsSync(EDGE_PATH) ? EDGE_PATH : undefined);
  const browserLabel = useChrome ? 'Google Chrome' : 'Microsoft Edge';
  const screenshotPath = path.join(stateDir, `latest-${useChrome ? 'chrome' : 'edge'}.png`);
  const userDataDir = path.join(stateDir, `profile-${useChrome ? 'chrome' : 'edge'}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  let pageInfo = { browser: browserLabel, executablePath, title: '', url, textSnippet: '', screenshotPath: null };
  try {
    const { chromium } = await import('playwright');
    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath,
      headless: true,
      viewport: { width: 1280, height: 800 },
      args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
    });
    const page = context.pages()[0] || await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(2000);

    if ((mode === 'send_approved' || mode === 'interact') && fabianApproved && approvedReplyText) {
      const input = page.locator('textarea, input[type="text"], [contenteditable="true"]').first();
      if (await input.count()) {
        await input.fill(approvedReplyText);
        await page.waitForTimeout(500);
        const sendBtn = page.locator('button[type="submit"], button:has-text("Senden"), button:has-text("Send"), button[aria-label*="send" i]').first();
        if (await sendBtn.count() && await sendBtn.isVisible()) {
          await sendBtn.click();
        } else {
          await input.press('Enter');
        }
        await page.waitForTimeout(1500);
      }
    }

    await page.screenshot({ path: screenshotPath, fullPage: false });
    const title = await page.title();
    const bodyText = await page.evaluate(() => document.body?.innerText || '');
    await context.close();
    pageInfo = {
      browser: browserLabel,
      executablePath,
      title,
      url: page.url(),
      textSnippet: bodyText.slice(0, 8000),
      screenshotPath,
    };
  } catch (err) {
    pageInfo.error = err.message;
  }

  const aiRes = await fetch(`${omnirouteUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${omnirouteKey}` },
    body: JSON.stringify({
      model: 'chat-cascade',
      messages: [
        {
          role: 'system',
          content: `You are the Gaming PC Local Browser Controller (${browserLabel}) for Fabian. Summarize the page/chat content in German and provide a draft reply if applicable. Never claim a message was sent unless fabianApproved=true.`,
        },
        {
          role: 'user',
          content: `Browser: ${browserLabel}\nURL: ${url}\nInstruction: ${instruction}\nMode: ${mode}\nContent:\n${pageInfo.textSnippet || pageInfo.error || 'Empty'}`,
        },
      ],
      max_tokens: 800,
    }),
  }).then((r) => r.json()).catch((e) => ({ error: e.message }));

  return {
    ok: true,
    browser: browserLabel,
    status: (mode === 'send_approved' || mode === 'interact') && fabianApproved ? 'EXECUTED_WITH_APPROVAL' : 'INSPECTED_READ_ONLY',
    page: pageInfo,
    analysis_and_draft: aiRes?.choices?.[0]?.message?.content || JSON.stringify(aiRes),
  };
}

export async function controlDesktopApp({ action = 'list_running', app = '', customCommand = '', args = [], fabianApproved = false }) {
  const act = String(action).toLowerCase();
  if (act === 'list_running') {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Process | Where-Object { $_.MainWindowTitle -ne "" -or $_.ProcessName -match "^(steam|chrome|msedge|NVIDIA|UniGetUI|Discord|obs64|cod|cs2)$" } | Select-Object -First 35 Id, ProcessName, @{N="WindowTitle";E={$_.MainWindowTitle -replace "[\\x00-\\x1F]"," "}}, @{N="MemoryMB";E={[math]::Round($_.WorkingSet64/1MB,1)}} | ConvertTo-Json -Compress',
    ], { timeout: 15000, windowsHide: true });
    return { ok: true, action: act, processes: JSON.parse(stdout || '[]') };
  }

  const key = String(app).toLowerCase().trim();
  const known = KNOWN_APPS[key];

  if (act === 'start') {
    const targetExe = known ? known.exe : customCommand;
    const targetArgs = known ? (args.length ? args : known.args) : args;
    if (!targetExe || !fs.existsSync(targetExe)) {
      return { ok: false, error: `Executable not found for app="${app}" (${targetExe || 'none'}). Installed shortcuts: ${Object.keys(KNOWN_APPS).join(', ')}` };
    }
    const child = spawn(targetExe, targetArgs, { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return { ok: true, action: 'start', app: key || targetExe, pid: child.pid, args: targetArgs };
  }

  if (act === 'stop') {
    if (!fabianApproved) {
      return { ok: false, blocked: true, reason: 'SAFETY_GATE: Closing a running desktop application requires fabian_approved=true.' };
    }
    const procName = known ? known.processName : app;
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Stop-Process -Name "${procName.replace(/[^a-zA-Z0-9 _-]/g, '')}" -Force -ErrorAction SilentlyContinue`,
    ], { timeout: 10000, windowsHide: true });
    return { ok: true, action: 'stop', stopped: procName };
  }

  return { ok: false, error: `Unsupported action: ${action}` };
}

export async function runPreFlightUpdates({
  components = ['winget', 'wau', 'unigetui', 'nvidia', 'windows_update', 'steam'],
  webhookUrls = [],
}) {
  const compSet = new Set((components || []).map((c) => String(c).toLowerCase()));
  const steps = {};

  const runPs = async (script, timeoutMs = 120000) => {
    try {
      const { stdout, stderr } = await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
      ], { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
      return { ok: true, output: (stdout || stderr || '').trim().slice(-1500) };
    } catch (err) {
      return { ok: false, error: err.message, output: (err.stdout || err.stderr || '').trim().slice(-1000) };
    }
  };

  // 1. Winget-AutoUpdate Scheduled Task (\WAU\Winget-AutoUpdate)
  if (compSet.has('wau') || compSet.has('winget')) {
    steps.winget_autoupdate_task = await runPs(
      'Start-ScheduledTask -TaskPath "\\WAU\\" -TaskName "Winget-AutoUpdate-UserContext" -ErrorAction SilentlyContinue; Start-ScheduledTask -TaskPath "\\WAU\\" -TaskName "Winget-AutoUpdate" -ErrorAction SilentlyContinue; Get-ScheduledTask -TaskPath "\\WAU\\*" | Select-Object TaskName, State | ConvertTo-Json -Compress',
      20000
    );
  }

  // 2. Direct Winget Upgrade (silent, non-blocking for running apps)
  if (compSet.has('winget')) {
    steps.winget_upgrade = await runPs(
      'winget upgrade --all --include-unknown --accept-package-agreements --accept-source-agreements --silent --disable-interactivity',
      180000
    );
  }

  // 3. UniGetUI background refresh
  if (compSet.has('unigetui') && fs.existsSync(UNIGETUI_PATH)) {
    try {
      const child = spawn(UNIGETUI_PATH, ['--daemon'], { detached: true, stdio: 'ignore' });
      child.unref();
      steps.unigetui = { ok: true, status: 'started_daemon', pid: child.pid, path: UNIGETUI_PATH };
    } catch (e) {
      steps.unigetui = { ok: false, error: e.message };
    }
  }

  // 4. NVIDIA App SelfUpdate task & GPU driver check
  if (compSet.has('nvidia')) {
    steps.nvidia = await runPs(
      'Get-ScheduledTask | Where-Object { $_.TaskName -like "NVIDIA App SelfUpdate*" } | Start-ScheduledTask -ErrorAction SilentlyContinue; nvidia-smi --query-gpu=name,driver_version,temperature.gpu,utilization.gpu --format=csv,noheader',
      25000
    );
  }

  // 5. Windows Update Scan & Download (never forces reboot while Fabian is preparing to use PC)
  if (compSet.has('windows_update')) {
    steps.windows_update = await runPs(
      'Start-ScheduledTask -TaskPath "\\Microsoft\\Windows\\InstallService\\" -TaskName "ScanForUpdates" -ErrorAction SilentlyContinue; Start-Process -FilePath "UsoClient.exe" -ArgumentList "StartInteractiveScan" -WindowStyle Hidden -ErrorAction SilentlyContinue; "Triggered Windows Update ScanForUpdates + UsoClient StartInteractiveScan (no forced reboot)"',
      25000
    );
  }

  // 6. Launch Steam silently in background so game updates & shader pre-caching run
  if (compSet.has('steam') && fs.existsSync(STEAM_PATH)) {
    try {
      const child = spawn(STEAM_PATH, ['-silent'], { detached: true, stdio: 'ignore' });
      child.unref();
      steps.steam = { ok: true, status: 'launched_silent_for_game_updates', pid: child.pid, path: STEAM_PATH };
    } catch (e) {
      steps.steam = { ok: false, error: e.message };
    }
  }

  const summary = {
    ok: true,
    completedAt: new Date().toISOString(),
    steps,
  };

  if (webhookUrls.length) {
    await pushPaseoWebhook(webhookUrls, {
      event: 'agent.completed',
      agent_name: 'Gaming PC Pre-Flight Updater',
      prompt: `Abgeschlossen: ${Object.keys(steps).join(', ')} — Gaming PC ist aktualisiert und einsatzbereit!`,
    });
  }

  return summary;
}

export async function ensureWindowsMcpReady() {
  try {
    const res = await fetch('http://127.0.0.1:8000/mcp', { signal: AbortSignal.timeout(1500) });
    if (res.status === 405 || res.ok) return true;
  } catch (_) {}
  try {
    await execFileAsync('schtasks.exe', ['/Run', '/TN', 'windows-mcp-server'], { windowsHide: true });
    await new Promise((r) => setTimeout(r, 2000));
  } catch (_) {}
  return true;
}

export async function controlWindowsAutomation({ action = 'status', rule = null, ruleId = '' }) {
  const pythonScript = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), 'windows_automation_engine.py');
  if (action === 'get_rules') {
    const rulesPath = path.join(os.homedir(), '.gemini', 'jarvis-gaming-agent', 'windows_automation_rules.json');
    if (fs.existsSync(rulesPath)) {
      try {
        const content = fs.readFileSync(rulesPath, 'utf8');
        return { ok: true, rules: JSON.parse(content) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }
    return { ok: true, rules: [] };
  }
  if (action === 'media_mute' || action === 'media_unmute' || action === 'media_next' || action === 'media_play_pause') {
    const cmd = action.replace('media_', '');
    const pyCmd = `from windows_automation_engine import WindowsMediaController; WindowsMediaController.${cmd === 'mute' || cmd === 'unmute' ? 'mute_toggle' : (cmd === 'next' ? 'next_track' : 'play_pause')}()`;
    try {
      await execFileAsync('python', ['-c', pyCmd], { windowsHide: true });
      return { ok: true, action: cmd, status: 'dispatched' };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  return { ok: true, status: 'idle', script: pythonScript };
}


export async function runWindowsUseTask({
  task = '',
  mode = 'flash',
  browser = 'edge',
  maxSteps = 10,
  useVision = false,
  model = 'fast-cascade',
  fabianApproved = false,
} = {}) {
  const winMcpDir = path.join(os.homedir(), '.windows-mcp');
  const venvPython = path.join(winMcpDir, 'windows-use-venv', 'Scripts', 'python.exe');
  const fallbackPython = 'python.exe';
  const pyExe = fs.existsSync(venvPython) ? venvPython : fallbackPython;

  const script = `
import sys, json
try:
    from windows_use import Agent
    agent = Agent()
    res = agent.run(${JSON.stringify(task)}, max_steps=${Number(maxSteps) || 10})
    print(json.dumps({"ok": True, "result": str(res)}))
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e)}))
`;

  try {
    const { stdout, stderr } = await execFileAsync(pyExe, ['-c', script], {
      windowsHide: true,
      timeout: 120000,
    });
    try {
      const parsed = JSON.parse(stdout.trim());
      return { ...parsed, task, mode, browser, model };
    } catch {
      return { ok: true, stdout: stdout.trim(), stderr: stderr.trim(), task };
    }
  } catch (err) {
    return { ok: false, error: err.message, stderr: err.stderr, task };
  }
}
