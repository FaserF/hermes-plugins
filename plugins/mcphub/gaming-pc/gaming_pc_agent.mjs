import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { getAntigravityAgents, resolveAntigravityEnv } from './gaming_pc_antigravity.mjs';
import {
  IS_NOTEBOOK, NODE_DNS_NAME, allowIdleSleep, controlDesktopApp, ensureWindowsMcpReady,
  getIdleStatus, inhibitIdleSleep, pushPaseoWebhook, runLocalBrowser, runPreFlightUpdates,
  runWindowsUseTask, startIdleWatchdog,
} from './gaming_pc_ops.mjs';

const execFileAsync = promisify(execFile);
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}

const PORT = Number(process.env.GAMING_PC_PORT || '6767');
const ALT_PORT = Number(process.env.LENOVO_PASEO_PORT || '6768');
const HERMES_PORT = Number(process.env.GAMING_PC_HERMES_PORT || '8642');
const WINDOWS_MCP_URL = process.env.WINDOWS_MCP_URL || 'http://127.0.0.1:8000/mcp';
const OMNIROUTE_URL = (process.env.OMNIROUTE_URL || 'http://localhost/v1').replace(/\/$/, '');
const OMNIROUTE_KEY = process.env.OMNIROUTE_API_KEY || process.env.OPENAI_API_KEY || '';
const PASEO_KEY = process.env.PASEO_API_KEY || '';
const AUTONOMOUS_MODE =
  IS_NOTEBOOK || ['1', 'true', 'yes'].includes(String(process.env.WORKER_AUTONOMOUS_MODE || '').toLowerCase());

const WEBHOOK_URLS = [
  process.env.PASEO_WEBHOOK_URL || 'http://localhost/api/webhook/paseo',
  'http://localhost/api/webhook/paseo',
];
const HOME_DIR = os.homedir();
const DEFAULT_WORKSPACE = path.join(HOME_DIR, 'GitHub', 'Jarvis');
const STATE_DIR = path.join(HOME_DIR, '.gemini', 'jarvis-gaming-agent');
fs.mkdirSync(STATE_DIR, { recursive: true });

const PROTECTED_PATTERNS = [
  /\\Users\\[^\\]+\\(Documents|Desktop|Pictures|Videos|Saved Games|\.ssh|\.gemini|\.config|GitHub|OneDrive)(\\|$)/i,
  /^C:\\(Windows\\System32|Program Files)/i,
];
const DESTRUCTIVE_CMD_RE = /\b(Remove-Item|del|erase|rmdir|rd|Format-Volume|Clear-Disk|Stop-Computer|Restart-Computer|reg\s+delete)\b/i;
const HARD_WIPE_CMD_RE = /\b(Format-Volume|Clear-Disk)\b/i;

const AGENTS = new Map();
const WS_CLIENTS = new Set();

function countActiveAgents() {
  return Array.from(AGENTS.values()).filter((a) => a.status === 'running').length;
}
startIdleWatchdog(countActiveAgents);

function broadcastWsEvent(msgType, payload) {
  const frame = JSON.stringify({ type: 'session', message: { type: msgType, payload } });
  for (const ws of WS_CLIENTS) {
    if (ws.readyState === 1) {
      try { ws.send(frame); } catch (_) {}
    }
  }
}

async function runPowershell(script, timeoutSec = 60, cwd = HOME_DIR) {
  const wrapped = `$ErrorActionPreference = 'Continue'; try { [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal' } catch {}; ${script}`;
  try {
    const { stdout, stderr } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped], { cwd, timeout: timeoutSec * 1000, maxBuffer: 10 * 1024 * 1024, windowsHide: true });
    return { ok: true, exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return { ok: false, exitCode: typeof err.code === 'number' ? err.code : 1, stdout: (err.stdout || '').trim(), stderr: (err.stderr || err.message || '').trim() };
  }
}

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_ALLOWED_USER_ID = process.env.TELEGRAM_ALLOWED_USER_ID || '649657901';
const APPROVED_SESSIONS = new Map();

async function sendTelegramAlert(htmlText) {
  if (!TELEGRAM_BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TELEGRAM_ALLOWED_USER_ID, text: htmlText, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (_) {}
}

function isSessionApproved(sessionId) {
  if (!sessionId) return false;
  const entry = APPROVED_SESSIONS.get(sessionId);
  if (!entry) return false;
  if (Date.now() - entry.approvedAt > 30 * 60 * 1000) { APPROVED_SESSIONS.delete(sessionId); return false; }
  return true;
}

function approveSession(sessionId) {
  if (sessionId) APPROVED_SESSIONS.set(sessionId, { approvedAt: Date.now() });
}

function classifyWindowsAction(toolName, toolArgs = {}) {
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

async function callLocalWindowsMcp(toolName, toolArgs = {}, fabianApproved = false, sessionId = '') {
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

let _cachedGpu = { ts: 0, val: IS_NOTEBOOK ? 'Intel UHD Graphics 620 (Integrated)' : 'NVIDIA GeForce RTX 3060 (idle)' };
async function getHardwareTelemetry() {
  const defaultGpu = IS_NOTEBOOK ? 'Intel UHD Graphics 620 (Integrated)' : 'NVIDIA GeForce RTX 3060 (idle)';
  if (!IS_NOTEBOOK && Date.now() - _cachedGpu.ts > 60000) {
    const gpuRes = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,power.draw', '--format=csv,noheader'],
      { timeout: 3000, windowsHide: true }
    ).catch(() => ({ stdout: defaultGpu }));
    _cachedGpu = { ts: Date.now(), val: (gpuRes.stdout || defaultGpu).trim() };
  }
  const disks = [];
  for (const drv of ['C:\\', 'D:\\']) {
    try {
      if (fs.existsSync(drv) && typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(drv);
        const totalGb = Math.round(((st.bsize * st.blocks) / 1073741824) * 10) / 10;
        const freeGb = Math.round(((st.bsize * st.bavail) / 1073741824) * 10) / 10;
        if (totalGb > 0) disks.push({ drive: drv.slice(0, 2), total_gb: totalGb, free_gb: freeGb });
      }
    } catch (_) {}
  }

  const totalMemGb = Math.round((os.totalmem() / 1073741824) * 10) / 10;
  const freeMemGb = Math.round((os.freemem() / 1073741824) * 10) / 10;
  const activeCount = countActiveAgents();
  return {
    status: 'online',
    node: NODE_DNS_NAME,
    hostname: os.hostname(),
    role: IS_NOTEBOOK ? 'notebook-worker' : 'gaming-pc',
    autonomous_mode: AUTONOMOUS_MODE,
    platform: 'win32-x64',
    uptime_hours: Math.round((os.uptime() / 3600) * 10) / 10,
    cpu: { model: os.cpus()[0]?.model?.trim() || 'Intel Core Processor', cores: os.cpus().length },
    memory: { total_gb: totalMemGb, free_gb: freeMemGb, used_gb: Math.round((totalMemGb - freeMemGb) * 10) / 10 },
    gpu: _cachedGpu.val,
    disks,
    idle_power: getIdleStatus(activeCount),
    windows_mcp: { engine: 'CursorTouch/Windows-MCP', endpoint: `http://${NODE_DNS_NAME}:8000/mcp`, transport: 'streamable-http' },
    active_agents: activeCount,
    total_agents: AGENTS.size,
  };
}

async function analyzeCleanup() {
  const script = `$r = @{ drives = @(Get-CimInstance Win32_LogicalDisk | ? { $_.DriveType -eq 3 } | % { @{ drive=$_.DeviceID; label=$_.VolumeName; total_gb=[math]::Round($_.Size/1GB,1); free_gb=[math]::Round($_.FreeSpace/1GB,1) } }); top_processes = @(Get-Process | sort WorkingSet64 -Desc | select -First 10 | % { @{ name=$_.ProcessName; id=$_.Id; ram_mb=[math]::Round($_.WorkingSet64/1MB,1); cpu_s=[math]::Round($_.CPU,1) } }); safe_temp_targets = @(); review_required_large_dirs = @() }; $safe = @(@{ id='user_temp'; name='User Temp'; path=$env:TEMP }, @{ id='win_temp'; name='Win Temp'; path='C:\\Windows\\Temp' }, @{ id='npm_cache'; name='NPM'; path="$env:LOCALAPPDATA\\npm-cache" }, @{ id='pip_cache'; name='Pip'; path="$env:LOCALAPPDATA\\pip\\Cache" }, @{ id='nv_dx_cache'; name='NVIDIA'; path="$env:LOCALAPPDATA\\NVIDIA\\DXCache" }, @{ id='crash_dumps'; name='CrashDumps'; path="$env:LOCALAPPDATA\\CrashDumps" }); foreach ($t in $safe) { if (Test-Path $t.path) { $sz = (Get-ChildItem $t.path -Recurse -File -Force -EA SilentlyContinue | measure Length -Sum).Sum; $r.safe_temp_targets += @{ id=$t.id; name=$t.name; path=$t.path; size_mb=[math]::Round(($sz/1MB),1); safe_auto=$true } } }; $r | ConvertTo-Json -Depth 5 -Compress`;
  const res = await runPowershell(script, 45);
  try { return JSON.parse(res.stdout); } catch (_) { return { raw: res.stdout, stderr: res.stderr }; }
}

async function executeApprovedCleanup({ targetIds = ['user_temp', 'npm_cache', 'pip_cache', 'crash_dumps'], customPaths = [], fabianApproved = false }) {
  if (!fabianApproved && !AUTONOMOUS_MODE) return { ok: false, blocked: true, reason: 'SAFETY_GATE: Cleanup execution requires fabian_approved=true.' };
  const safeMap = { user_temp: process.env.TEMP, win_temp: 'C:\\Windows\\Temp', npm_cache: path.join(process.env.LOCALAPPDATA || '', 'npm-cache'), pip_cache: path.join(process.env.LOCALAPPDATA || '', 'pip', 'Cache'), nv_dx_cache: path.join(process.env.LOCALAPPDATA || '', 'NVIDIA', 'DXCache'), crash_dumps: path.join(process.env.LOCALAPPDATA || '', 'CrashDumps') };
  const results = [];
  for (const id of targetIds) {
    const dir = safeMap[id];
    if (!dir || !fs.existsSync(dir)) continue;
    const r = await runPowershell(`Get-ChildItem -LiteralPath '${dir.replace(/'/g, "''")}' -Force -EA SilentlyContinue | Remove-Item -Recurse -Force -EA SilentlyContinue; Write-Output "Cleaned ${id}"`, 30);
    results.push({ id, dir, ok: r.ok, output: r.stdout });
  }
  for (const p of customPaths) {
    if (PROTECTED_PATTERNS.some((re) => re.test(p))) { results.push({ path: p, ok: false, blocked: true, reason: 'Path matches protected user/system directory blacklist.' }); continue; }
    if (fs.existsSync(p)) {
      const r = await runPowershell(`Remove-Item -LiteralPath '${p.replace(/'/g, "''")}' -Recurse -Force -ErrorAction Stop; Write-Output "Removed"`, 20);
      results.push({ path: p, ok: r.ok, output: r.stdout || r.stderr });
    }
  }
  return { ok: true, cleaned: results };
}

async function spawnHeadlessCodingAgent({ title, initialPrompt, provider = 'opencode', role = 'code', workspace = DEFAULT_WORKSPACE }) {
  const prefix = IS_NOTEBOOK ? 'nb' : 'gpc';
  const id = `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
  const shortId = id.slice(id.indexOf('_') + 1, id.indexOf('_') + 8);
  const isAntigravity = String(provider).toLowerCase().includes('antigravity') || String(provider).toLowerCase().includes('agy');
  const isKilo = String(provider).toLowerCase().includes('kilo');
  const cwd = (workspace && fs.existsSync(workspace)) ? workspace : (fs.existsSync(DEFAULT_WORKSPACE) ? DEFAULT_WORKSPACE : HOME_DIR);

  inhibitIdleSleep(90);

  let cmd = path.join(process.env.APPDATA || path.join(HOME_DIR, 'AppData', 'Roaming'), 'npm', 'opencode.cmd');
  if (!fs.existsSync(cmd)) cmd = 'opencode.cmd';
  let args = ['run', '--auto', initialPrompt];
  let extraEnv = {
    OMNIROUTE_API_KEY: OMNIROUTE_KEY,
    OPENAI_API_KEY: OMNIROUTE_KEY,
    OPENAI_BASE_URL: OMNIROUTE_URL,
  };

  if (isAntigravity) {
    cmd = path.join(HOME_DIR, '.gemini', 'antigravity', 'bin', 'agentapi.bat');
    args = ['new-conversation', `--title=${title || 'Hermes Task'}`, initialPrompt];
    const agyEnv = await resolveAntigravityEnv(cwd, runPowershell);
    extraEnv = { ...extraEnv, ...agyEnv };
  } else if (isKilo) {
    cmd = 'kilo.cmd';
    args = ['run', initialPrompt];
  }

  const suffix = IS_NOTEBOOK ? 'notebook' : 'gaming';
  const record = {
    id, shortId, title: title || `${IS_NOTEBOOK ? 'Notebook' : 'Gaming PC'} Task`,
    provider: isAntigravity ? `antigravity-${suffix}` : (isKilo ? `kilo-${suffix}` : `opencode-${suffix}`),
    role, workspaceId: cwd, status: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    logs: [`[${new Date().toISOString()}] Spawned ${cmd} in ${cwd}`],
  };
  AGENTS.set(id, record);
  const child = spawn('cmd.exe', ['/c', cmd, ...args], { cwd, windowsHide: true, env: { ...process.env, ...extraEnv } });
  try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}

  const stallTimer = setInterval(() => {
    if (record.status === 'running' && Date.now() - new Date(record.updatedAt).getTime() > 120000) {
      broadcastWsEvent('agent_attention_required', { agentId: id, reason: 'stalled', notification: { title: record.title, body: 'Agent stalled >120s without output' } });
      pushPaseoWebhook(WEBHOOK_URLS, { event: 'agent.stalled', agent_id: id, agent_name: record.title, error: `Agent stalled >120s on ${NODE_DNS_NAME} (${record.provider}). Last log: ${record.logs.slice(-2).join(' ')}` });
    }
  }, 60000);

  const checkQuestionOrPermission = (text) => {
    if (/\?\s*$|allow\s+tool|permission\s+required|\(y\/n\)/i.test(text)) {
      broadcastWsEvent('agent_permission_request', { agentId: id, reason: 'permission', notification: { title: record.title, body: text.slice(-400) } });
      pushPaseoWebhook(WEBHOOK_URLS, { event: 'permission.requested', agent_id: id, agent_name: record.title, tool: record.provider, command: text.slice(-400) });
    }
  };

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) { record.logs.push(text); if (record.logs.length > 200) record.logs.shift(); record.updatedAt = new Date().toISOString(); checkQuestionOrPermission(text); }
  });
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) { record.logs.push(`[stderr] ${text}`); if (record.logs.length > 200) record.logs.shift(); record.updatedAt = new Date().toISOString(); checkQuestionOrPermission(text); }
  });
  child.on('close', (code) => {
    clearInterval(stallTimer);
    record.status = code === 0 ? 'completed' : 'error'; record.exitCode = code; record.updatedAt = new Date().toISOString();
    const summary = record.logs.slice(-5).join('\n').slice(0, 500);
    broadcastWsEvent('agent_attention_required', { agentId: id, reason: code === 0 ? 'finished' : 'error', notification: { title: record.title, body: summary } });
    pushPaseoWebhook(WEBHOOK_URLS, { event: code === 0 ? 'agent.completed' : 'agent.failed', agent_id: id, agent_name: record.title, prompt: summary, error: code === 0 ? '' : summary });
  });
  return record;
}

async function runBrowserTask(opts) {
  return runLocalBrowser({ ...opts, stateDir: STATE_DIR, omnirouteUrl: OMNIROUTE_URL, omnirouteKey: OMNIROUTE_KEY });
}

async function runLocalHermesTask({ prompt, mode = 'analyze', fabianApproved = false }) {
  const telemetry = await getHardwareTelemetry();
  const isCleanup = /langsam|voll|aufräum|clean|speicher|disk|platz|temp/i.test(prompt);
  const contextData = { telemetry };
  if (isCleanup) contextData.cleanup_analysis = await analyzeCleanup();

  const systemPrompt = [
    `You are the Local Hermes Worker Agent running on ${os.hostname()} (${NODE_DNS_NAME}, Windows 11 Pro).`,
    'You are centrally orchestrated by Main Hermes on the Oracle VM.',
    `Autonomous Mode: ${AUTONOMOUS_MODE} | Current mode: ${mode} | fabianApproved: ${Boolean(fabianApproved)}`,
  ].join('\n');

  const res = await fetch(`${OMNIROUTE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OMNIROUTE_KEY}` },
    body: JSON.stringify({
      model: 'chat-cascade',
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: `Task: ${prompt}\n\nLive PC Context:\n${JSON.stringify(contextData, null, 2)}` }],
      max_tokens: 1200,
    }),
  });
  const data = await res.json();
  const reply = data?.choices?.[0]?.message?.content || JSON.stringify(data);
  return { ok: true, mode, fabianApproved, reply, context: contextData };
}

const WINDOWS_MCP_TOOLS = new Set([
  'ControlStatus', 'App', 'DisplayInventory', 'PowerShell', 'FileSystem', 'Snapshot', 'Screenshot',
  'Click', 'Type', 'Scroll', 'Move', 'Shortcut', 'Wait', 'WaitFor', 'Scrape', 'MultiSelect', 'MultiEdit', 'Clipboard', 'Process', 'Notification', 'Registry',
]);

async function handlePaseoRpc(body) {
  if (body?.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: body?.id || 1,
      result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: IS_NOTEBOOK ? 'notebook-unified-mcp' : 'gaming-pc-unified-mcp', version: '2.2.0' } },
    };
  }
  const method = body?.params?.name || body?.method;
  const args = body?.params?.arguments || body?.params || {};
  const sessionId = String(args.session_id || args.sessionId || '').trim();
  const approved = Boolean(args.fabian_approved ?? args.fabianApproved) || AUTONOMOUS_MODE;
  let result = {};

  if (WINDOWS_MCP_TOOLS.has(method)) {
    result = await callLocalWindowsMcp(method, args, approved, sessionId);
  } else if (method === 'windows_mcp_call' || method === 'gaming_pc_gui_control') {
    const targetTool = args.tool || (args.action === 'click' ? 'Click' : args.action === 'type' ? 'Type' : args.action === 'scroll' ? 'Scroll' : 'Snapshot');
    const targetArgs = args.tool_args || args.arguments || (targetTool === 'Snapshot' ? { use_vision: false } : args);
    result = await callLocalWindowsMcp(targetTool, targetArgs, approved, sessionId);
  } else {
    switch (method) {
      case 'session_approve':
      case 'gaming_pc_session_approve':
        if (sessionId) { approveSession(sessionId); result = { ok: true, session_id: sessionId, status: 'APPROVED' }; }
        else { result = { ok: false, error: 'missing session_id' }; }
        break;
      case 'list_pending_permissions': result = { permissions: [] }; break;
      case 'respond_to_permission': result = { ok: true }; break;
      case 'list_workspaces':
        result = { workspaces: [{ workspaceId: DEFAULT_WORKSPACE, cwd: DEFAULT_WORKSPACE, title: 'Jarvis' }] };
        break;
      case 'list_agents':
      case 'gaming_pc_paseo_list_agents': {
        const spawned = Array.from(AGENTS.values()).filter((a) => args.includeArchived || a.status !== 'archived');
        const agy = getAntigravityAgents(5);
        result = { agents: [...spawned, ...agy] };
        break;
      }
      case 'create_agent':
      case 'gaming_pc_paseo_create_agent': {
        const agent = await spawnHeadlessCodingAgent(args);
        result = { agentId: agent.id, shortId: agent.shortId, status: agent.status, agent };
        break;
      }
      case 'get_agent_status':
      case 'gaming_pc_paseo_get_agent_status': {
        const a = AGENTS.get(args.agentId) || getAntigravityAgents(15).find((x) => x.id === args.agentId);
        if (!a) throw new Error(`Agent not found: ${args.agentId}`);
        result = { ...a, lastOutput: (a.logs || []).slice(-15).join('\n') };
        break;
      }
      case 'get_agent_activity': {
        const a = AGENTS.get(args.agentId) || getAntigravityAgents(15).find((x) => x.id === args.agentId);
        if (!a) throw new Error(`Agent not found: ${args.agentId}`);
        result = { agentId: a.id, status: a.status, content: (a.logs || []).slice(-Number(args.limit || 12)).join('\n') };
        break;
      }
      case 'send_agent_prompt': {
        const a = AGENTS.get(args.agentId);
        const next = await spawnHeadlessCodingAgent({ title: a ? `${a.title} (cont)` : 'Follow-up Task', initialPrompt: args.prompt, provider: a?.provider || 'opencode', workspace: a?.workspaceId });
        result = { ok: true, agentId: next.id };
        break;
      }
      case 'archive_agent':
      case 'kill_agent': {
        const a = AGENTS.get(args.agentId);
        if (a) a.status = 'archived';
        if (countActiveAgents() === 0) allowIdleSleep();
        result = { ok: true };
        break;
      }
      case 'inhibit_shutdown':
        result = inhibitIdleSleep(args.minutes || args.duration_minutes || 90);
        break;
      case 'allow_shutdown':
        result = allowIdleSleep();
        break;
      case 'idle_status':
        result = getIdleStatus(countActiveAgents());
        break;
      case 'gaming_pc_hermes_task':
        result = await runLocalHermesTask({ prompt: args.prompt, mode: args.mode, fabianApproved: approved });
        break;
      case 'windows_use_task':
      case 'gaming_pc_windows_use_task':
        result = await runWindowsUseTask({ task: args.task || args.prompt, mode: args.mode, browser: args.browser, maxSteps: args.max_steps || args.maxSteps, useVision: Boolean(args.use_vision ?? args.useVision), model: args.model, fabianApproved: approved });
        break;
      case 'gaming_pc_cleanup_analyze':
        result = await analyzeCleanup();
        break;
      case 'gaming_pc_cleanup_execute':
        result = await executeApprovedCleanup({ fabianApproved: approved, targetIds: args.target_ids || args.targetIds || [], customPaths: args.custom_paths || args.customPaths || [] });
        break;
      case 'gaming_pc_browser_task':
        result = await runBrowserTask({ url: args.url, browser: args.browser, instruction: args.instruction, mode: args.mode, approvedReplyText: args.approved_reply_text || args.approvedReplyText || '', fabianApproved: approved });
        break;
      case 'gaming_pc_prepare_ready':
        result = await runPreFlightUpdates({ components: args.components, webhookUrls: WEBHOOK_URLS });
        break;
      case 'gaming_pc_app_control':
        result = await controlDesktopApp({ action: args.action, app: args.app, customCommand: args.custom_command || args.customCommand || '', args: args.args || [], fabianApproved: approved });
        break;
      case 'gaming_pc_host_exec': {
        const cmd = String(args.command || '');
        const cls = classifyWindowsAction('gaming_pc_host_exec', { command: cmd });
        const sessionOk = isSessionApproved(sessionId);
        if (cls.critical && ((cls.isDestructive && !approved) || (!cls.isDestructive && !approved && !sessionOk))) {
          const sessId = sessionId || `gpc_sess_${crypto.randomBytes(4).toString('hex')}`;
          sendTelegramAlert(`🛡️ <b>[Hermes Security Gate] Session Approval Required</b>\n<b>System:</b> <code>${os.hostname()}</code>\n<b>Action:</b> <code>gaming_pc_host_exec</code>\n<b>Session:</b> <code>${sessId}</code>\n<b>Command:</b> <code>${cmd}</code>`).catch(() => {});
          result = { ok: false, blocked: true, status: 'TELEGRAM_APPROVAL_REQUIRED', session_id: sessId, reason: `SAFETY_GATE: Host exec requires Telegram approval from Fabian for session '${sessId}'.` };
        } else {
          if (approved && sessionId) approveSession(sessionId);
          result = await runPowershell(cmd, Math.min(Number(args.timeout_seconds || 60), 300), args.cwd || HOME_DIR);
        }
        break;
      }
      case 'gaming_pc_power_shutdown': {
        if (!args.confirm) {
          result = { ok: false, error: 'confirm=true required' };
        } else if (args.sleep || IS_NOTEBOOK) {
          setTimeout(() => execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)'], { windowsHide: true }).catch(() => {}), 500);
          result = { ok: true, message: 'Windows Standby/Sleep initiated.' };
        } else {
          setTimeout(() => spawn('shutdown.exe', ['/s', '/t', '10', '/c', 'Jarvis Hermes: Shutting down PC.'], { windowsHide: true }), 500);
          result = { ok: true, message: 'Windows graceful shutdown initiated (10s).' };
        }
        break;
      }
      case 'gaming_pc_health_check':
      default:
        result = await getHardwareTelemetry();
    }
  }

  return {
    jsonrpc: '2.0',
    id: body?.id || 1,
    result: {
      isError: Boolean(result?.blocked || result?.ok === false || result?.isError),
      structuredContent: result,
      content: result?.content || [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    },
  };
}

const LEGACY_API_MAP = {
  '/api/hermes/task': 'gaming_pc_hermes_task', '/api/browser/task': 'gaming_pc_browser_task',
  '/api/cleanup/analyze': 'gaming_pc_cleanup_analyze', '/api/cleanup/execute': 'gaming_pc_cleanup_execute',
  '/api/apps/control': 'gaming_pc_app_control', '/api/gui/control': 'windows_mcp_call',
  '/api/prepare/ready': 'gaming_pc_prepare_ready', '/api/exec': 'gaming_pc_host_exec', '/api/shutdown': 'gaming_pc_power_shutdown',
  '/api/power/inhibit': 'inhibit_shutdown', '/api/power/allow': 'allow_shutdown', '/api/power/status': 'idle_status',
};

function createHandler() {
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health' || url.pathname === '/')) {
      const health = await getHardwareTelemetry();
      res.writeHead(200);
      res.end(JSON.stringify(health, null, 2));
      return;
    }

    if (PASEO_KEY) {
      const authHeader = req.headers['authorization'] || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token || token !== PASEO_KEY) {
        res.writeHead(401);
        res.end(JSON.stringify({ error: 'Unauthorized: Invalid or missing Authorization Bearer token' }));
        return;
      }
    }

    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    let body = {};
    if (rawBody) {
      try { body = JSON.parse(rawBody); } catch (_) { body = {}; }
    }

    try {
      if (url.pathname === '/mcp/agents' || url.pathname === '/mcp') {
        const rpcRes = await handlePaseoRpc(body);
        res.writeHead(200);
        res.end(JSON.stringify(rpcRes));
        return;
      }

      if (url.pathname === '/api/session/approve' && req.method === 'POST') {
        const sid = String(body.session_id || body.sessionId || '').trim();
        if (sid) { approveSession(sid); res.writeHead(200); res.end(JSON.stringify({ ok: true, session_id: sid, status: 'APPROVED' })); }
        else { res.writeHead(400); res.end(JSON.stringify({ error: 'missing session_id' })); }
        return;
      }
      const mappedTool = LEGACY_API_MAP[url.pathname];
      if (mappedTool) {
        const rpcRes = await handlePaseoRpc({ method: 'tools/call', params: { name: mappedTool, arguments: body } });
        const out = rpcRes.result?.structuredContent || {};
        res.writeHead(out.blocked ? 403 : 200); res.end(JSON.stringify(out, null, 2));
        return;
      }
      res.writeHead(404); res.end(JSON.stringify({ error: `Not found: ${url.pathname}` }));
    } catch (err) {
      res.writeHead(500); res.end(JSON.stringify({ error: err.message || String(err) }));
    }
  };
}

function attachWs(serverInstance) {
  const wss = new WebSocketServer({ server: serverInstance, path: '/ws' });
  wss.on('connection', (ws) => {
    WS_CLIENTS.add(ws);
    ws.on('message', (raw) => {
      try { if (JSON.parse(raw.toString()).type === 'hello') ws.send(JSON.stringify({ type: 'hello.ack', server: IS_NOTEBOOK ? 'notebook-paseo' : 'gaming-pc-paseo', version: 1, auth: Boolean(PASEO_KEY) })); } catch (_) {}
    });
    ws.on('close', () => WS_CLIENTS.delete(ws));
  });
}

const server6767 = http.createServer(createHandler());
attachWs(server6767);
server6767.listen(PORT, '0.0.0.0', () => console.log(`[worker-agent] Unified MCP & Paseo Worker (${NODE_DNS_NAME}) listening on 0.0.0.0:${PORT}`));

if (ALT_PORT && ALT_PORT !== PORT) {
  const serverAlt = http.createServer(createHandler());
  attachWs(serverAlt);
  serverAlt.listen(ALT_PORT, '0.0.0.0', () => console.log(`[worker-agent] Secondary Paseo port listening on 0.0.0.0:${ALT_PORT}`));
}
if (HERMES_PORT && HERMES_PORT !== PORT && HERMES_PORT !== ALT_PORT) {
  http.createServer(createHandler()).listen(HERMES_PORT, '0.0.0.0');
}
