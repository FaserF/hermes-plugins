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
  IS_NOTEBOOK, NODE_DNS_NAME, allowIdleSleep, controlDesktopApp,
  getIdleStatus, inhibitIdleSleep, pushPaseoWebhook, runLocalBrowser, runPreFlightUpdates,
  runWindowsUseTask, startIdleWatchdog,
} from './gaming_pc_ops.mjs';
import {
  AUTONOMOUS_MODE, HOME_DIR, approveSession, callLocalWindowsMcp,
  classifyWindowsAction, isSessionApproved, runPowershell, sendTelegramAlert,
} from './gaming_pc_security.mjs';
import { analyzeCleanup, executeApprovedCleanup, getHardwareTelemetry } from './gaming_pc_telemetry.mjs';

const execFileAsync = promisify(execFile);
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}

const PORT = Number(process.env.GAMING_PC_PORT || '6767');
const ALT_PORT = Number(process.env.LENOVO_PASEO_PORT || '6768');
const HERMES_PORT = Number(process.env.GAMING_PC_HERMES_PORT || '8642');
const OMNIROUTE_URL = (process.env.OMNIROUTE_URL || 'http://localhost/v1').replace(/\/$/, '');
const OMNIROUTE_KEY = process.env.OMNIROUTE_API_KEY || process.env.OPENAI_API_KEY || '';
const PASEO_KEY = process.env.PASEO_API_KEY || '';

const WEBHOOK_URLS = [
  process.env.PASEO_WEBHOOK_URL || 'http://localhost/api/webhook/paseo',
  'http://localhost/api/webhook/paseo',
];
const DEFAULT_WORKSPACE = path.join(HOME_DIR, 'GitHub', 'Jarvis');
const STATE_DIR = path.join(HOME_DIR, '.gemini', 'jarvis-gaming-agent');
fs.mkdirSync(STATE_DIR, { recursive: true });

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
  const telemetry = await getHardwareTelemetry(countActiveAgents(), AGENTS.size);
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
        result = await getHardwareTelemetry(countActiveAgents(), AGENTS.size);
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
      const health = await getHardwareTelemetry(countActiveAgents(), AGENTS.size);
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
