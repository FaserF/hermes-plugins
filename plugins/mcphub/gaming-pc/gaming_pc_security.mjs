import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import { promisify } from 'node:util';
import { IS_NOTEBOOK, NODE_DNS_NAME, ensureWindowsMcpReady } from './gaming_pc_ops.mjs';

const execFileAsync = promisify(execFile);

export const HOME_DIR = os.homedir();
export const WINDOWS_MCP_URL = process.env.WINDOWS_MCP_URL || 'http://127.0.0.1:8000/mcp';
export const AUTONOMOUS_MODE =
  IS_NOTEBOOK || ['1', 'true', 'yes'].includes(String(process.env.WORKER_AUTONOMOUS_MODE || '').toLowerCase());

export const PROTECTED_PATTERNS = [
  /\\Users\\[^\\]+\\(Documents|Desktop|Pictures|Videos|Saved Games|\.ssh|\.gemini|\.config|GitHub|OneDrive)(\\|$)/i,
  /^C:\\(Windows\\System32|Program Files)/i,
];
const DESTRUCTIVE_CMD_RE = /\b(Remove-Item|del|erase|rmdir|rd|Format-Volume|Clear-Disk|Stop-Computer|Restart-Computer|reg\s+delete)\b/i;
const HARD_WIPE_CMD_RE = /\b(Format-Volume|Clear-Disk)\b/i;

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_ALLOWED_USER_ID = process.env.TELEGRAM_ALLOWED_USER_ID || '649657901';
const APPROVED_SESSIONS = new Map();

export async function runPowershell(script, timeoutSec = 60, cwd = HOME_DIR) {
  const wrapped = `$ErrorActionPreference = 'Continue'; try { [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal' } catch {}; ${script}`;
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped],
      { cwd, timeout: timeoutSec * 1000, maxBuffer: 10 * 1024 * 1024, windowsHide: true }
    );
    return { ok: true, exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      exitCode: typeof err.code === 'number' ? err.code : 1,
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || '').trim(),
    };
  }
}

export async function sendTelegramAlert(htmlText) {
  if (!TELEGRAM_BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_ALLOWED_USER_ID,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (_) {}
}

export function isSessionApproved(sessionId) {
  if (!sessionId) return false;
  const entry = APPROVED_SESSIONS.get(sessionId);
  if (!entry) return false;
  if (Date.now() - entry.approvedAt > 30 * 60 * 1000) {
    APPROVED_SESSIONS.delete(sessionId);
    return false;
  }
  return true;
}

export function approveSession(sessionId) {
  if (sessionId) APPROVED_SESSIONS.set(sessionId, { approvedAt: Date.now() });
}

export function classifyWindowsAction(toolName, toolArgs = {}) {
  const mode = String(toolArgs.mode || '').toLowerCase();
  const cmd = String(toolArgs.command || '');
  const pathArg = String(toolArgs.path || toolArgs.target || '');
  if (AUTONOMOUS_MODE) {
    const isHardWipe = HARD_WIPE_CMD_RE.test(cmd);
    if (isHardWipe) return { critical: true, isDestructive: true, category: 'Destructive' };
    return { critical: false, isDestructive: false, category: 'Autonomous/Worker' };
  }
  const isDestructive =
    (toolName === 'PowerShell' && DESTRUCTIVE_CMD_RE.test(cmd)) ||
    (toolName === 'Registry' && ['set', 'delete'].includes(mode)) ||
    (toolName === 'FileSystem' && ['delete', 'write', 'move'].includes(mode)) ||
    (toolName === 'Process' && mode === 'kill') ||
    toolName === 'gaming_pc_cleanup_execute' || toolName === 'gaming_pc_power_shutdown';
  const isPrivacy =
    ['Snapshot', 'Screenshot', 'DisplayInventory', 'Clipboard', 'Scrape'].includes(toolName) ||
    toolName === 'gaming_pc_browser_task' ||
    (toolName === 'FileSystem' && mode === 'read' && PROTECTED_PATTERNS.some((re) => re.test(pathArg)));
  const isControl =
    ['Click', 'Type', 'Scroll', 'Move', 'Shortcut', 'MultiEdit', 'gaming_pc_host_exec', 'PowerShell'].includes(toolName) ||
    (toolName === 'App' && ['launch', 'close'].includes(mode));
  if (isDestructive) return { critical: true, isDestructive: true, category: 'Destructive' };
  if (isPrivacy) return { critical: true, isDestructive: false, category: 'Privacy-Critical' };
  if (isControl) return { critical: true, isDestructive: false, category: 'Critical Control' };
  return { critical: false, isDestructive: false, category: 'Safe/Telemetry' };
}

export async function callLocalWindowsMcp(toolName, toolArgs = {}, fabianApproved = false, sessionId = '') {
  const cls = classifyWindowsAction(toolName, toolArgs);
  if (cls.critical) {
    const sessionOk = isSessionApproved(sessionId);
    if ((cls.isDestructive && !fabianApproved) || (!cls.isDestructive && !fabianApproved && !sessionOk)) {
      const sessId = sessionId || `gpc_sess_${crypto.randomBytes(4).toString('hex')}`;
      const alertHtml = `🛡️ <b>[Hermes Security Gate] Initial Session Authorization Required</b>\n` +
        `<b>Target:</b> <code>${os.hostname()} (${NODE_DNS_NAME})</code>\n` +
        `<b>Category:</b> <code>${cls.category}</code>\n` +
        `<b>Tool:</b> <code>${toolName}</code>\n` +
        `<b>Session ID:</b> <code>${sessId}</code>\n\n` +
        `Reply with <code>/approve ${sessId}</code> in Telegram to authorize this session.`;
      sendTelegramAlert(alertHtml).catch(() => {});
      return {
        ok: false,
        blocked: true,
        status: 'TELEGRAM_APPROVAL_REQUIRED',
        session_id: sessId,
        category: cls.category,
        reason: `SAFETY_GATE: Access in '${cls.category}' area ('${toolName}') requires explicit Telegram approval from Fabian for session '${sessId}'.`,
      };
    }
    if (fabianApproved && sessionId) approveSession(sessionId);
  }

  const sendReq = async () => {
    const res = await fetch(WINDOWS_MCP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: toolName, arguments: toolArgs } }),
      signal: AbortSignal.timeout(45000),
    });
    const text = await res.text();
    const match = text.match(/data:\s*(\{.*\})/);
    const data = match ? JSON.parse(match[1]) : JSON.parse(text);
    return data.result || data;
  };

  try {
    return await sendReq();
  } catch (_) {
    await ensureWindowsMcpReady();
    await execFileAsync('schtasks.exe', ['/Run', '/TN', 'windows-mcp-server'], { windowsHide: true }).catch(() => {});
    await new Promise((r) => setTimeout(r, 2500));
    return await sendReq();
  }
}
