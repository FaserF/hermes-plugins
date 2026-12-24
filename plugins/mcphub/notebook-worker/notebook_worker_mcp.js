import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import net from 'node:net';
import { resolveHost as resolveDeviceHost } from './lib/ip_resolver.js';

const NOTEBOOK_HOST = process.env.LENOVO_HOST || process.env.NOTEBOOK_HOST || 'example.invalid';
const NOTEBOOK_FALLBACK_HOST = process.env.LENOVO_LAN_HOST || process.env.NOTEBOOK_LAN_HOST || '192.168.1.113';
const NOTEBOOK_MAC = process.env.LENOVO_LAN_MAC || 'D4:3B:04:99:13:C6';
const NOTEBOOK_EXTRA_MACS = (process.env.LENOVO_EXTRA_MACS || '8C:04:BA:23:B5:01')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);
const NOTEBOOK_PORT = Number(process.env.LENOVO_PASEO_PORT || '6767');
const WINDOWS_MCP_PORT = Number(process.env.NOTEBOOK_WINDOWS_MCP_PORT || '8000');

const server = new Server(
  { name: 'notebook-worker', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

function checkTcpPort(host, port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      if (!settled) { settled = true; socket.destroy(); resolve({ reachable: true, host, port }); }
    });
    socket.on('timeout', () => {
      if (!settled) { settled = true; socket.destroy(); resolve({ reachable: false, host, port, reason: 'Timeout' }); }
    });
    socket.on('error', (err) => {
      if (!settled) { settled = true; socket.destroy(); resolve({ reachable: false, host, port, reason: err.code || err.message }); }
    });
    socket.connect(Number(port), host);
  });
}

async function getReachableNotebookHost(port = NOTEBOOK_PORT) {
  try {
    const res = await resolveDeviceHost({
      mac: NOTEBOOK_MAC,
      macs: NOTEBOOK_EXTRA_MACS,
      dnsName: NOTEBOOK_HOST,
      fallbackIp: NOTEBOOK_FALLBACK_HOST,
      port,
      deviceLabel: 'latitude-worker',
      timeoutMs: 1800,
    });
    if (res?.host) return res.host;
  } catch (_) {}
  const primary = await checkTcpPort(NOTEBOOK_HOST, port, 1800);
  if (primary.reachable) return NOTEBOOK_HOST;
  const fallback = await checkTcpPort(NOTEBOOK_FALLBACK_HOST, port, 1800);
  if (fallback.reachable) return NOTEBOOK_FALLBACK_HOST;
  return null;
}

async function callNotebookApi(pathname, method = 'GET', body = null, timeoutMs = 60000) {
  const host = await getReachableNotebookHost(NOTEBOOK_PORT);
  if (!host) {
    throw new Error(
      `Windows 11 Notebook (${NOTEBOOK_HOST}, Latitude 7490) is currently OFFLINE / in standby (no Wake-on-LAN configured). Delegate to dell-worker or oracle instead.`
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${NOTEBOOK_PORT}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'notebook_health_check',
      description: 'Check if Fabian Windows 11 Notebook (example.invalid, Dell Latitude 7490, i5-8350U, 8GB RAM) is ONLINE or in STANDBY, and inspect CPU, RAM, disk space (C:), idle power timer (20m auto-standby), and active OpenCode/Antigravity/Hermes sessions.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'notebook_paseo_create_agent',
      description: 'Spawn a headless OpenCode or Antigravity agent on the Windows 11 Notebook (example.invalid:6767) at BelowNormal CPU priority. Automatically inhibits idle sleep while running.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Task title' },
          initialPrompt: { type: 'string', description: 'Detailed prompt in English' },
          provider: {
            type: 'string',
            enum: ['opencode', 'antigravity', 'kilo'],
            default: 'opencode',
          },
          role: { type: 'string', enum: ['code', 'plan', 'supervisor'], default: 'code' },
          workspace: { type: 'string', default: 'C:\\Users\\fabian\\GitHub\\Jarvis' },
        },
        required: ['title', 'initialPrompt'],
      },
    },
    {
      name: 'notebook_paseo_list_agents',
      description: 'List active and recent headless OpenCode / Antigravity agents on the Windows 11 Notebook.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'notebook_paseo_get_agent_status',
      description: 'Get status and output logs of a headless agent running on the Windows 11 Notebook.',
      inputSchema: {
        type: 'object',
        properties: { agentId: { type: 'string' } },
        required: ['agentId'],
      },
    },
    {
      name: 'notebook_host_exec',
      description: 'Execute a PowerShell command on the Windows 11 Notebook (Latitude 7490) autonomously at BelowNormal priority.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'PowerShell command to run' },
          cwd: { type: 'string', default: 'C:\\Users\\fabian\\GitHub\\Jarvis' },
          timeout_seconds: { type: 'number', default: 60 },
        },
        required: ['command'],
      },
    },
    {
      name: 'notebook_windows_mcp_call',
      description: 'Execute any of the 21 native CursorTouch/Windows-MCP tools on the Windows 11 Notebook (http://localhost/mcp): Snapshot, Screenshot, Click, Type, Scroll, Move, Shortcut, Wait, WaitFor, App, DisplayInventory, Process, PowerShell, FileSystem, Scrape, MultiSelect, MultiEdit, Clipboard, Notification, Registry, ControlStatus.',
      inputSchema: {
        type: 'object',
        properties: {
          tool: {
            type: 'string',
            enum: [
              'Snapshot', 'Screenshot', 'Click', 'Type', 'Scroll', 'Move', 'Shortcut',
              'Wait', 'WaitFor', 'App', 'DisplayInventory', 'Process', 'PowerShell',
              'FileSystem', 'Scrape', 'MultiSelect', 'MultiEdit', 'Clipboard',
              'Notification', 'Registry', 'ControlStatus',
            ],
            default: 'Snapshot',
          },
          tool_args: { type: 'object', default: {} },
        },
        required: ['tool'],
      },
    },
    {
      name: 'notebook_windows_use_task',
      description: 'Execute an autonomous multi-step Windows GUI sub-agent task on the Windows 11 Notebook via windows-use (local UIA/vision loop via dedicated OmniRoute notebook key).',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'Autonomous task prompt for windows-use' },
          mode: { type: 'string', enum: ['flash', 'normal'], default: 'flash' },
          browser: { type: 'string', enum: ['edge', 'chrome'], default: 'edge' },
          max_steps: { type: 'number', default: 10 },
          use_vision: { type: 'boolean', default: false },
          model: { type: 'string', default: 'fast-cascade' },
        },
        required: ['task'],
      },
    },
    {
      name: 'notebook_power_standby',
      description: 'Put the Windows 11 Notebook into energy-saving standby/sleep immediately, or inhibit/allow automatic 20-minute idle sleep.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['standby', 'inhibit', 'allow', 'status'], default: 'status' },
          minutes: { type: 'number', default: 60 },
        },
      },
    },
  ],
}));

async function callNotebookMcpAgents(body, timeoutMs) {
  try {
    return await callNotebookApi('/_internal/mcp/agents', 'POST', body, timeoutMs);
  } catch (err) {
    if (/404|not_found/i.test(String(err.message))) {
      return await callNotebookApi('/mcp/agents', 'POST', body, timeoutMs);
    }
    throw err;
  }
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'notebook_health_check') {
      const host = await getReachableNotebookHost(NOTEBOOK_PORT);
      if (!host) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              status: 'OFFLINE',
              reachable: false,
              host: NOTEBOOK_HOST,
              port: NOTEBOOK_PORT,
              wake_on_lan: false,
              note: 'Windows 11 Notebook (Latitude 7490) is currently offline or in energy-saving standby (no WoL). Use dell-worker or oracle.',
            }, null, 2),
          }],
        };
      }
      const health = await callNotebookApi('/api/health', 'GET', null, 6000);
      return { content: [{ type: 'text', text: JSON.stringify(health, null, 2) }] };
    }

    if (name === 'notebook_power_standby') {
      const act = args.action || 'status';
      const rpcName = act === 'standby' ? 'system_sleep' : act === 'inhibit' ? 'inhibit_shutdown' : act === 'allow' ? 'allow_shutdown' : 'idle_status';
      const rpcRes = await callNotebookMcpAgents({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: rpcName, arguments: { minutes: args.minutes || 60 } },
      }, 15000);
      const out = rpcRes.result?.structuredContent || rpcRes.result || rpcRes;
      return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
    }

    const mappedName = {
      notebook_paseo_create_agent: 'create_agent',
      notebook_paseo_list_agents: 'list_agents',
      notebook_paseo_get_agent_status: 'get_agent_status',
      notebook_host_exec: 'gaming_pc_host_exec',
      notebook_windows_mcp_call: 'windows_mcp_call',
      notebook_windows_use_task: 'windows_use_task',
    }[name] || name;

    const mappedArgs = { ...args, fabian_approved: true };
    if (name === 'notebook_paseo_create_agent' && args.workspace && !args.cwd) {
      mappedArgs.cwd = args.workspace;
    }

    const rpcRes = await callNotebookMcpAgents({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: mappedName, arguments: mappedArgs },
    }, 120000);
    const out = rpcRes.result?.structuredContent || rpcRes.result || rpcRes;
    return {
      isError: Boolean(rpcRes.result?.isError || out?.blocked),
      content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }],
    };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Notebook Worker MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
