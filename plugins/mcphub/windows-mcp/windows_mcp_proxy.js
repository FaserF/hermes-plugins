import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import net from 'node:net';
import { resolveHost as resolveDeviceHost } from './lib/ip_resolver.js';

const GAMING_PC_HOST = process.env.GAMING_PC_HOST || 'example.invalid';
// Nur noch letzter Fallback: massgeblich ist die MAC-Auflösung ueber den Router.
const GAMING_PC_LAN_HOST = process.env.GAMING_PC_LAN_HOST || '192.168.1.58';
const GAMING_PC_LAN_MAC = process.env.GAMING_PC_LAN_MAC || 'BC:E9:2F:9D:FF:9C';
const GAMING_PC_EXTRA_MACS = (process.env.GAMING_PC_EXTRA_MACS || '20:2B:20:1D:11:4F')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);
const WINDOWS_MCP_PORT = Number(process.env.WINDOWS_MCP_PORT || '8000');
const HA_MCP_URL = process.env.HA_MCP_URL || 'http://localhost/private_O1UeaaT87_0OkM-dOOSGbA';
const HA_DESK_POWER_BOOLEAN = process.env.HA_DESK_POWER_BOOLEAN || 'input_boolean.fabian_pc_strom';
const HA_DESK_SWITCH = process.env.HA_DESK_SWITCH || 'switch.fabian_schreibtisch';
const HA_OPENWRT_WOL_BUTTON = process.env.HA_OPENWRT_WOL_BUTTON || 'button.fabian_pc_lan_wake_on_lan';

const server = new Server(
  { name: 'windows-mcp', version: '2.0.0' },
  { capabilities: { tools: {} } }
);

function checkTcpPort(host, port, timeoutMs = 2500) {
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

// MAC-basierte dynamische Auflösung (DHCP-Lease -> statisch -> DNS -> Fallback).
let lastLoggedWindowsHost = null;
async function getReachableWindowsHost() {
  const res = await resolveDeviceHost({
    mac: GAMING_PC_LAN_MAC,
    macs: GAMING_PC_EXTRA_MACS,
    dnsName: GAMING_PC_HOST,
    fallbackIp: GAMING_PC_LAN_HOST,
    port: WINDOWS_MCP_PORT,
    deviceLabel: 'gaming-pc/windows-mcp',
    timeoutMs: 2000,
  });
  if (res.host && res.host !== lastLoggedWindowsHost) {
    console.error(`[windows-mcp] aufgeloest: ${res.host}:${WINDOWS_MCP_PORT} (Quelle: ${res.source}, MAC ${GAMING_PC_LAN_MAC})`);
    lastLoggedWindowsHost = res.host;
  }
  return res.host;
}

async function callHomeAssistantTool(toolName, toolArgs) {
  const payload = {
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: { name: toolName, arguments: toolArgs },
  };
  const res = await fetch(HA_MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const match = text.match(/data:\s*(\{.*\})/);
  if (match) {
    const data = JSON.parse(match[1]);
    if (data.error) throw new Error(data.error.message || 'Home Assistant JSON-RPC Error');
    return data.result?.structuredContent || data.result;
  }
  return JSON.parse(text);
}

async function startGamingPc(maxWaitSec = 90) {
  const existingHost = await getReachableWindowsHost();
  if (existingHost) {
    return { alreadyOnline: true, host: existingHost, elapsedSec: 0 };
  }

  // 1. Desk Power
  await callHomeAssistantTool('ha_call_service', {
    domain: 'input_boolean',
    service: 'turn_on',
    entity_id: HA_DESK_POWER_BOOLEAN,
  });
  await callHomeAssistantTool('ha_call_service', {
    domain: 'switch',
    service: 'turn_on',
    entity_id: HA_DESK_SWITCH,
  });

  // Standby wait
  await new Promise((r) => setTimeout(r, 6000));

  // 2. OpenWrt WoL
  await callHomeAssistantTool('ha_call_service', {
    domain: 'button',
    service: 'press',
    entity_id: HA_OPENWRT_WOL_BUTTON,
  });

  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitSec * 1000) {
    await new Promise((r) => setTimeout(r, 3500));
    const host = await getReachableWindowsHost();
    if (host) {
      return {
        alreadyOnline: false,
        host,
        elapsedSec: Math.round((Date.now() - startTime) / 1000) + 6,
      };
    }
  }
  throw new Error(`Desk power ON & WoL triggered, but Gaming PC did not come online within ${maxWaitSec}s.`);
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const host = await getReachableWindowsHost();
  if (!host) {
    // Return start tool + status when offline
    return {
      tools: [
        {
          name: 'windows_start_pc',
          description: 'Start the Windows Gaming PC via Desk Power (input_boolean.fabian_pc_strom -> switch.fabian_schreibtisch) and OpenWrt Wake-on-LAN (button.fabian_pc_lan_wake_on_lan). MANDATORY: Starting the PC ALWAYS requires explicit confirmation from Fabian in Telegram (fabian_approved=true)!',
          inputSchema: {
            type: 'object',
            properties: {
              fabian_approved: {
                type: 'boolean',
                description: 'Must be true ONLY after Fabian explicitly confirmed starting the Gaming PC in Telegram.',
              },
            },
            required: ['fabian_approved'],
          },
        },
        {
          name: 'windows_get_power_status',
          description: 'Check whether the Windows Gaming PC is currently ONLINE or OFFLINE/SLEEPING.',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'windows_execute_action',
          description: 'Forward an action or tool call to native CursorTouch/Windows-MCP on the Gaming PC.',
          inputSchema: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'Target tool on Windows-MCP' },
              arguments: { type: 'object', description: 'Arguments for the tool' },
            },
            required: ['tool'],
          },
        },
      ],
    };
  }

  // If online, proxy tools from native Windows-MCP
  try {
    const res = await fetch(`http://${host}:${WINDOWS_MCP_PORT}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      signal: AbortSignal.timeout(3000),
    });
    const data = await res.json();
    const nativeTools = data.result?.tools || [];
    return {
      tools: [
        {
          name: 'windows_start_pc',
          description: 'Start Windows Gaming PC via Desk Power & WoL (already online).',
          inputSchema: { type: 'object', properties: { fabian_approved: { type: 'boolean' } }, required: ['fabian_approved'] },
        },
        {
          name: 'windows_get_power_status',
          description: 'Check whether the Windows Gaming PC is currently ONLINE or OFFLINE.',
          inputSchema: { type: 'object', properties: {} },
        },
        ...nativeTools,
      ],
    };
  } catch (_) {
    return {
      tools: [
        {
          name: 'windows_start_pc',
          description: 'Start Windows Gaming PC via Desk Power & WoL.',
          inputSchema: { type: 'object', properties: { fabian_approved: { type: 'boolean' } }, required: ['fabian_approved'] },
        },
        {
          name: 'windows_get_power_status',
          description: 'Check power status.',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
    };
  }
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'windows_get_power_status') {
    const host = await getReachableWindowsHost();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              status: host ? 'ONLINE' : 'OFFLINE',
              reachableHost: host,
              port: WINDOWS_MCP_PORT,
              notice: host
                ? 'Gaming PC is online and ready for Windows-MCP automation.'
                : 'Gaming PC is currently asleep/offline. Call windows_start_pc(fabian_approved=true) after asking Fabian.',
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === 'windows_start_pc') {
    if (!args?.fabian_approved) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'BLOCKED: Starting the Gaming PC unconditionally requires Fabian\'s prior Telegram approval (fabian_approved=true)! Ask Fabian first.',
          },
        ],
      };
    }
    try {
      const res = await startGamingPc();
      return {
        content: [
          {
            type: 'text',
            text: `Gaming PC successfully started! Host: ${res.host} (online after ${res.elapsedSec}s).`,
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed starting Gaming PC: ${err.message}` }],
      };
    }
  }

  // All other commands require the host to be online
  const host = await getReachableWindowsHost();
  if (!host) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `Gaming PC (${GAMING_PC_HOST}) is currently OFFLINE / ASLEEP. Command '${name}' cannot be executed. Ask Fabian in Telegram to approve starting the PC, then call windows_start_pc(fabian_approved=true).`,
        },
      ],
    };
  }

  // Proxy to native Windows-MCP
  try {
    const targetTool = name === 'windows_execute_action' ? args.tool : name;
    const targetArgs = name === 'windows_execute_action' ? args.arguments || {} : args || {};

    const res = await fetch(`http://${host}:${WINDOWS_MCP_PORT}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: targetTool, arguments: targetArgs },
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json();
    return data.result || data;
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Windows-MCP error on ${host}: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
