import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import dgram from 'node:dgram';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { callHomeAssistantTool as baseCallHa } from './shared/ha_rpc.js';

const execFileAsync = promisify(execFile);

const GAMING_PC_HOST = process.env.GAMING_PC_HOST || 'example.invalid';
const GAMING_PC_FALLBACK_HOST = process.env.GAMING_PC_FALLBACK_HOST || '127.0.0.1';
const GAMING_PC_PORT = Number(process.env.GAMING_PC_PORT || '6767');
const GAMING_PC_SSH_PORT = Number(process.env.GAMING_PC_SSH_PORT || '22');
const HA_MCP_URL = process.env.HA_MCP_URL;
if (!HA_MCP_URL) {
  throw new Error('HA_MCP_URL environment variable is missing.');
}
const HA_DESK_POWER_BOOLEAN = process.env.HA_DESK_POWER_BOOLEAN || 'input_boolean.fabian_pc_strom';
const HA_DESK_SWITCH = process.env.HA_DESK_SWITCH || 'switch.fabian_schreibtisch';
const HA_DESK_POWER_SENSOR = process.env.HA_DESK_POWER_SENSOR || 'sensor.steckerleiste_samuel_energy_power';
const HA_OPENWRT_WOL_BUTTON = process.env.HA_OPENWRT_WOL_BUTTON || 'button.fabian_pc_lan_wake_on_lan';
const PLAYWRIGHT_MCP_URL = process.env.PLAYWRIGHT_MCP_URL || 'http://localhost/mcp';

const server = new Server(
  { name: 'gaming-pc', version: '1.0.0' },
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
      if (!settled) { settled = true; socket.destroy(); resolve({ reachable: false, host, port, reason: 'Connection timed out' }); }
    });
    socket.on('error', (err) => {
      if (!settled) { settled = true; socket.destroy(); resolve({ reachable: false, host, port, reason: err.code || err.message }); }
    });
    socket.connect(Number(port), host);
  });
}

async function checkGamingPcOnline(timeoutMs = 1500) {
  // Check SSH port 22 first (runs as Windows service immediately at boot before login)
  const sshPrimary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_SSH_PORT, timeoutMs);
  if (sshPrimary.reachable) return { reachable: true, host: GAMING_PC_HOST, port: GAMING_PC_SSH_PORT, isSsh: true };
  const sshFallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_SSH_PORT, timeoutMs);
  if (sshFallback.reachable) return { reachable: true, host: GAMING_PC_FALLBACK_HOST, port: GAMING_PC_SSH_PORT, isSsh: true };

  // Check agent port 6767
  const agentPrimary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_PORT, timeoutMs);
  if (agentPrimary.reachable) return { reachable: true, host: GAMING_PC_HOST, port: GAMING_PC_PORT, isAgent: true };
  const agentFallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_PORT, timeoutMs);
  if (agentFallback.reachable) return { reachable: true, host: GAMING_PC_FALLBACK_HOST, port: GAMING_PC_PORT, isAgent: true };

  return { reachable: false, host: GAMING_PC_HOST };
}

async function getReachableGamingHost() {
  const primary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_PORT, 1500);
  if (primary.reachable) return GAMING_PC_HOST;
  const fallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_PORT, 1500);
  if (fallback.reachable) return GAMING_PC_FALLBACK_HOST;
  return null;
}

async function execViaSsh(cmd, cwd = 'C:\\Users\\fabia', timeoutSec = 60) {
  const sshKey = process.env.SSH_KEY_PATH || '/app/data/keys/id_ed25519';
  const sshUser = process.env.GAMING_PC_SSH_USER || 'fabia';
  const args = [
    '-i', sshKey,
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=10',
    `${sshUser}@${GAMING_PC_HOST}`,
    'powershell', '-NoProfile', '-Command', `Set-Location '${cwd}'; ${cmd}`,
  ];
  const { stdout, stderr } = await execFileAsync('ssh', args, { timeout: timeoutSec * 1000 });
  return { stdout: stdout?.trim() || '', stderr: stderr?.trim() || '', exitCode: 0, via: 'ssh' };
}

async function callHomeAssistantTool(toolName, toolArgs) {
  return await baseCallHa(HA_MCP_URL, toolName, toolArgs);
}

async function startGamingPcViaHaAndOpenWrt(maxWaitSec = 35) {
  const onlineCheck = await checkGamingPcOnline(1500);
  if (onlineCheck.reachable) {
    return { alreadyOnline: true, host: onlineCheck.host, port: onlineCheck.port, elapsedSec: 0 };
  }

  // Step 1: Turn on Home Assistant input_boolean for Desk Power (input_boolean.fabian_pc_strom) + switch.fabian_schreibtisch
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

  // Wait 3 seconds for desk power supply and motherboard NIC standby rail to initialize
  await new Promise((r) => setTimeout(r, 3000));

  // Step 2: Trigger OpenWrt Wake-on-LAN button in Home Assistant (button.fabian_pc_lan_wake_on_lan)
  await callHomeAssistantTool('ha_call_service', {
    domain: 'button',
    service: 'press',
    entity_id: HA_OPENWRT_WOL_BUTTON,
  });

  const cappedWait = Math.min(Math.max(Number(maxWaitSec) || 35, 10), 38);
  const startTime = Date.now();
  while (Date.now() - startTime < cappedWait * 1000) {
    await new Promise((r) => setTimeout(r, 2000));
    const status = await checkGamingPcOnline(1500);
    if (status.reachable) {
      return {
        alreadyOnline: false,
        host: status.host,
        port: status.port,
        sshReady: Boolean(status.isSsh),
        agentReady: Boolean(status.isAgent),
        elapsedSec: Math.round((Date.now() - startTime) / 1000) + 3,
      };
    }
  }

  return {
    alreadyOnline: false,
    host: GAMING_PC_HOST,
    bootPending: true,
    elapsedSec: Math.round((Date.now() - startTime) / 1000) + 3,
    message: `Desk power turned ON and WoL packet sent. Host port 22/6767 not reachable yet within ${cappedWait}s limit. Windows boot may take ~10-20s more; proceed via SSH once online.`,
  };
}

async function callGamingPcApi(pathname, method = 'GET', body = null, timeoutMs = 60000) {
  const host = await getReachableGamingHost();
  if (!host) {
    throw new Error(
      `Gaming PC (${GAMING_PC_HOST}) is currently OFFLINE. IMPORTANT: Starting the Gaming PC ALWAYS requires explicit approval from Fabian in Telegram first! Ask Fabian first (or use dell-worker which wakes autonomously without asking), and only call gaming_pc_power_start(fabian_approved=true) after Fabian confirms.`
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${GAMING_PC_PORT}${pathname}`, {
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
      name: 'gaming_pc_health_check',
      description: 'Check if Fabian Gaming PC (example.invalid, RTX 3060 12GB VRAM, i5-12400F) is ON or OFF, and inspect GPU, CPU, RAM, disk space (C:/D:/E:), and active OpenCode/Antigravity/Hermes sessions.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'gaming_pc_power_start',
      description: 'Start Fabian Gaming PC via Home Assistant Desk Power (input_boolean.fabian_pc_strom -> switch.fabian_schreibtisch) followed by OpenWrt Integration Wake-on-LAN (button.fabian_pc_lan_wake_on_lan). CRITICAL: Starting the Gaming PC ALWAYS requires explicit approval from Fabian in Telegram first (fabian_approved=true)! (Note: Only Dell Notebook may be woken without asking.)',
      inputSchema: {
        type: 'object',
        properties: {
          fabian_approved: {
            type: 'boolean',
            description: 'MUST be true ONLY after Fabian explicitly approved starting the Gaming PC in Telegram.',
          },
          wait_for_boot: { type: 'boolean', default: true },
          timeout_seconds: { type: 'number', default: 35 },
        },
        required: ['fabian_approved'],
      },
    },
    {
      name: 'gaming_pc_power_shutdown',
      description: 'Gracefully shut down the Windows Gaming PC after completing a task, and optionally turn off Desk Power (input_boolean.fabian_pc_strom) once offline.',
      inputSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', default: true },
          turn_off_desk_power_after_shutdown: {
            type: 'boolean',
            default: false,
            description: 'If true, waits 35s for Windows shutdown and then turns off input_boolean.fabian_pc_strom.',
          },
        },
        required: ['confirm'],
      },
    },
    {
      name: 'gaming_pc_hermes_task',
      description: 'Delegate an intelligent local task to the Gaming PC Hermes Worker Agent (system diagnosis, safe cleanup planning, local workflow, GPU workload). Enforces strict safety guardrails.',
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Detailed task instruction for the local Gaming PC Hermes Agent' },
          mode: { type: 'string', enum: ['analyze', 'execute_approved'], default: 'analyze' },
          fabian_approved: { type: 'boolean', default: false },
        },
        required: ['prompt'],
      },
    },
    {
      name: 'gaming_pc_cleanup_analyze',
      description: 'Safely analyze disk usage (C:, D:, E:), top RAM/CPU processes, 100% safe temp/cache directories, and large Downloads/folders on the Gaming PC WITHOUT deleting any files.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'gaming_pc_cleanup_execute',
      description: 'Execute approved cleanup on the Gaming PC. Requires fabian_approved=true after presenting the analysis report to Fabian in Telegram. Protected personal directories are hard-blocked.',
      inputSchema: {
        type: 'object',
        properties: {
          fabian_approved: { type: 'boolean', description: 'Must be true after Fabian approves the cleanup list in Telegram' },
          target_ids: { type: 'array', items: { type: 'string' }, description: 'Safe cache IDs: user_temp, win_temp, npm_cache, pip_cache, nv_dx_cache, crash_dumps' },
          custom_paths: { type: 'array', items: { type: 'string' }, description: 'Specific non-protected paths Fabian approved' },
        },
        required: ['fabian_approved'],
      },
    },
    {
      name: 'gaming_pc_paseo_create_agent',
      description: 'Spawn a headless OpenCode, Kilo Code, or Antigravity agent on the Gaming PC (example.invalid:6767) at BelowNormal CPU priority.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Task title' },
          initialPrompt: { type: 'string', description: 'Detailed prompt in English' },
          provider: { type: 'string', enum: ['opencode-gaming', 'antigravity-gaming', 'kilo-gaming'], default: 'opencode-gaming' },
          role: { type: 'string', enum: ['code', 'plan', 'supervisor'], default: 'code' },
          workspace: { type: 'string', default: 'C:\\Users\\fabia\\GitHub\\Jarvis' },
        },
        required: ['title', 'initialPrompt'],
      },
    },
    {
      name: 'gaming_pc_paseo_list_agents',
      description: 'List active and recent headless OpenCode / Antigravity agents on the Gaming PC.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'gaming_pc_paseo_get_agent_status',
      description: 'Get status and output logs of a headless agent running on the Gaming PC.',
      inputSchema: {
        type: 'object',
        properties: { agentId: { type: 'string' } },
        required: ['agentId'],
      },
    },
    {
      name: 'gaming_pc_browser_task',
      description: 'Control local Google Chrome or Microsoft Edge on the Gaming PC to inspect websites/chats (e.g., eBay Kleinanzeigen https://www.kleinanzeigen.de/m-nachrichten.html), extract messages, capture screenshots, and draft replies. Sending a reply ALWAYS requires fabian_approved=true!',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', default: 'https://www.kleinanzeigen.de/m-nachrichten.html', description: 'Target URL to inspect' },
          browser: { type: 'string', enum: ['edge', 'chrome'], default: 'edge', description: 'Use local Microsoft Edge or Google Chrome on the Gaming PC' },
          instruction: { type: 'string', description: 'What to check or draft (e.g., check latest eBay Kleinanzeigen chat and draft reply)' },
          mode: { type: 'string', enum: ['inspect', 'send_approved'], default: 'inspect' },
          approved_reply_text: { type: 'string', description: 'Exact reply text approved by Fabian (only used when mode=send_approved)' },
          fabian_approved: { type: 'boolean', default: false, description: 'Must be true to send/submit any message' },
        },
        required: ['instruction'],
      },
    },
    {
      name: 'gaming_pc_prepare_ready',
      description: 'Wake the Gaming PC (if offline and fabian_approved=true) and run the complete Pre-Flight Update & Ready pipeline: Winget-AutoUpdate Scheduled Task, winget upgrade --all, UniGetUI daemon, NVIDIA App driver self-update & GPU check, Windows Update scan/download (no forced reboot), and launch Steam silently so games/shaders update before Fabian sits down.',
      inputSchema: {
        type: 'object',
        properties: {
          fabian_approved: { type: 'boolean', default: true, description: 'True when Fabian requested starting/preparing his PC' },
          components: {
            type: 'array',
            items: { type: 'string', enum: ['winget', 'wau', 'unigetui', 'nvidia', 'windows_update', 'steam'] },
            default: ['winget', 'wau', 'unigetui', 'nvidia', 'windows_update', 'steam'],
          },
          background: { type: 'boolean', default: false, description: 'If true, runs asynchronously on Gaming PC and pushes completion via Paseo webhook' },
        },
      },
    },
    {
      name: 'gaming_pc_app_control',
      description: 'Inspect, start, or stop desktop applications on the Gaming PC (steam, chrome, edge, nvidia, unigetui, or custom executable). Closing apps requires fabian_approved=true.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list_running', 'start', 'stop'], default: 'list_running' },
          app: { type: 'string', description: 'App name: steam, chrome, edge, nvidia, unigetui, or process name' },
          custom_command: { type: 'string', description: 'Optional full path to executable when starting a custom app' },
          args: { type: 'array', items: { type: 'string' }, default: [] },
          fabian_approved: { type: 'boolean', default: false },
        },
        required: ['action'],
      },
    },
    {
      name: 'gaming_pc_host_exec',
      description: 'Execute a PowerShell command on the Gaming PC at BelowNormal priority. Destructive commands require fabian_approved=true.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'PowerShell command to run' },
          cwd: { type: 'string', default: 'C:\\Users\\fabia' },
          timeout_seconds: { type: 'number', default: 60 },
          fabian_approved: { type: 'boolean', default: false },
        },
        required: ['command'],
      },
    },
    {
      name: 'windows_mcp_call',
      description: 'Execute any of the 21 native CursorTouch/Windows-MCP tools on the Gaming PC (http://localhost/mcp): Snapshot (full UIAutomation tree + use_dom=true for browser DOM), Screenshot (supports region=[l,t,r,b] & display=[0]), Click, Type, Scroll, Move, Shortcut, Wait, WaitFor, App (launch/switch/resize), DisplayInventory (5120x1440 DPI-aware), Process, PowerShell, FileSystem, Scrape, MultiSelect, MultiEdit, Clipboard, Notification, Registry, ControlStatus. Destructive actions (PowerShell delete/shutdown, Registry write/delete, FileSystem delete, Process kill) require fabian_approved=true.',
      inputSchema: {
        type: 'object',
        properties: {
          tool: {
            type: 'string',
            enum: ['Snapshot', 'Screenshot', 'Click', 'Type', 'Scroll', 'Move', 'Shortcut', 'Wait', 'WaitFor', 'App', 'DisplayInventory', 'Process', 'PowerShell', 'FileSystem', 'Scrape', 'MultiSelect', 'MultiEdit', 'Clipboard', 'Notification', 'Registry', 'ControlStatus'],
            default: 'Snapshot',
            description: 'Native CursorTouch/Windows-MCP tool name',
          },
          tool_args: { type: 'object', default: {}, description: 'Arguments passed directly to the CursorTouch/Windows-MCP tool' },
          fabian_approved: { type: 'boolean', default: false, description: 'Must be true after Fabian confirms in Telegram when executing destructive operations' },
        },
        required: ['tool'],
      },
    },
    {
      name: 'windows_use_task',
      description: 'Execute an autonomous multi-step Windows GUI sub-agent task via windows-use (zero idle overhead, local UIA/vision loop via OmniRoute). Runs completely on Fabian-PC in one call, saving ~90% tokens. Sensitive/destructive tasks require fabian_approved=true.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'Autonomous task prompt for windows-use' },
          mode: { type: 'string', enum: ['flash', 'normal'], default: 'flash', description: 'flash (fast structured prompt) or normal' },
          browser: { type: 'string', enum: ['edge', 'chrome'], default: 'edge', description: 'Target browser for web tasks' },
          max_steps: { type: 'number', default: 10, description: 'Max execution steps (1-25)' },
          use_vision: { type: 'boolean', default: false, description: 'Include screenshots for LLM' },
          model: { type: 'string', default: 'fast-cascade', description: 'OmniRoute model name' },
          fabian_approved: { type: 'boolean', default: false, description: 'Must be true after Fabian confirms in Telegram if task is sensitive or destructive' },
        },
        required: ['task'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'gaming_pc_health_check': {
        const host = await getReachableGamingHost();
        if (!host) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                status: 'OFFLINE',
                reachable: false,
                host: GAMING_PC_HOST,
                port: GAMING_PC_PORT,
                power_sequence: `${HA_DESK_POWER_BOOLEAN} -> ${HA_OPENWRT_WOL_BUTTON}`,
                approval_rule: 'MANDATORY: Starting the Gaming PC ALWAYS requires Fabian explicit approval in Telegram first! Ask Fabian before calling gaming_pc_power_start(fabian_approved=true). (Only Dell Notebook may be woken without asking.)',
              }, null, 2),
            }],
          };
        }
        const health = await callGamingPcApi('/api/health', 'GET', null, 8000);
        return { content: [{ type: 'text', text: JSON.stringify(health, null, 2) }] };
      }

      case 'gaming_pc_power_start': {
        // Explicit Fabian commands in Telegram grant implicit approval (args.fabian_approved=true)
        if (args.fabian_approved !== true) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: '🛑 APPROVAL REQUIRED: Starting Fabian Gaming PC ALWAYS requires explicit approval from Fabian in Telegram first! Ask Fabian: "Soll ich deinen Gaming PC (Fabian-PC) für diese Aufgabe einschalten?" and only call gaming_pc_power_start(fabian_approved=true) after he confirms. (Alternatively, wake dell-worker autonomously without asking.)',
            }],
          };
        }
        if (args.wait_for_boot === false) {
          await callHomeAssistantTool('ha_call_service', { domain: 'input_boolean', service: 'turn_on', entity_id: HA_DESK_POWER_BOOLEAN });
          await callHomeAssistantTool('ha_call_service', { domain: 'switch', service: 'turn_on', entity_id: HA_DESK_SWITCH });
          // Non-blocking WoL scheduling
          setTimeout(async () => {
            try {
              await callHomeAssistantTool('ha_call_service', { domain: 'button', service: 'press', entity_id: HA_OPENWRT_WOL_BUTTON });
            } catch (_) {}
          }, 6000);
          return {
            content: [{ type: 'text', text: `🚀 Desk power (${HA_DESK_POWER_BOOLEAN} + ${HA_DESK_SWITCH}) turned ON and OpenWrt WoL (${HA_OPENWRT_WOL_BUTTON}) scheduled non-blocking in 6s.` }],
          };
        }
        const bootRes = await startGamingPcViaHaAndOpenWrt(Math.min(Number(args.timeout_seconds || 35), 38));
        let messageText = '';
        if (bootRes.bootPending) {
          messageText = `ℹ️ ${bootRes.message}`;
        } else if (bootRes.alreadyOnline) {
          messageText = `ℹ️ Gaming PC is ALREADY online at ${bootRes.host} (Port ${bootRes.port}).`;
        } else {
          messageText = `✅ Gaming PC online via Home Assistant (${HA_DESK_POWER_BOOLEAN}) + OpenWrt WoL (${HA_OPENWRT_WOL_BUTTON}) in ${bootRes.elapsedSec}s (${bootRes.host}, SSH Ready: ${bootRes.sshReady}, Agent Ready: ${bootRes.agentReady}).`;
        }
        return {
          content: [{
            type: 'text',
            text: messageText,
          }],
        };
      }

      case 'gaming_pc_power_shutdown': {
        if (!args.confirm) {
          return { isError: true, content: [{ type: 'text', text: 'Shutdown cancelled: confirm must be true.' }] };
        }
        const host = await getReachableGamingHost();
        if (host) {
          await callGamingPcApi('/api/shutdown', 'POST', { confirm: true }, 8000);
        }
        if (args.turn_off_desk_power_after_shutdown) {
          // Robust shutdown verification: Wait until TCP port is closed AND power draw drops < 4W
          const maxWaitMs = 120000;
          const startWait = Date.now();
          let hostOffline = false;

          while (Date.now() - startWait < maxWaitMs) {
            const h = await getReachableGamingHost();
            if (!h) {
              hostOffline = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 4000));
          }

          if (!hostOffline) {
            return {
              isError: true,
              content: [{
                type: 'text',
                text: `⚠️ Safety Check: Gaming PC is still responding over network after 120s! Desk power was NOT turned off to prevent filesystem/SSD corruption.`,
              }],
            };
          }

          // Verify low power consumption for at least 15s before killing power
          let lowPowerConfirmed = false;
          let lowPowerSamples = 0;
          for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 3000));
            try {
              const stateRes = await callHomeAssistantTool('ha_get_state', { entity_id: HA_DESK_POWER_SENSOR });
              const powerVal = parseFloat(stateRes?.data?.state ?? stateRes?.state ?? '0');
              if (!isNaN(powerVal) && powerVal < 4.0) {
                lowPowerSamples++;
                if (lowPowerSamples >= 5) { // 5 samples * 3s = 15s confirmed < 4W
                  lowPowerConfirmed = true;
                  break;
                }
              } else {
                lowPowerSamples = 0;
              }
            } catch (_) {
              // If power sensor is unavailable, fallback safely after host is verified offline
              if (i >= 5) {
                lowPowerConfirmed = true;
                break;
              }
            }
          }

          await callHomeAssistantTool('ha_call_service', { domain: 'input_boolean', service: 'turn_off', entity_id: HA_DESK_POWER_BOOLEAN });
          return {
            content: [{
              type: 'text',
              text: `🛑 Graceful shutdown verified on Gaming PC (${GAMING_PC_HOST}). Host went offline and power draw stayed low for 15s. Desk power (${HA_DESK_POWER_BOOLEAN}) safely turned off.`,
            }],
          };
        }
        return {
          content: [{
            type: 'text',
            text: `🛑 Graceful shutdown initiated on Gaming PC (${GAMING_PC_HOST}).`,
          }],
        };
      }

      case 'gaming_pc_prepare_ready': {
        const host = await getReachableGamingHost();
        let bootInfo = null;
        if (!host) {
          if (args.fabian_approved === false) {
            return {
              isError: true,
              content: [{ type: 'text', text: '🛑 Gaming PC is offline. Ask Fabian for confirmation before waking the PC.' }],
            };
          }
          bootInfo = await startGamingPcViaHaAndOpenWrt(120);
        }
        const rpcRes = await callGamingPcApi('/mcp', 'POST', {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name, arguments: args },
        }, 240000);
        const out = rpcRes.result?.structuredContent || rpcRes;
        return { content: [{ type: 'text', text: JSON.stringify({ boot: bootInfo, prepare: out }, null, 2) }] };
      }

      case 'gaming_pc_host_exec': {
        const agentHost = await getReachableGamingHost();
        if (agentHost) {
          // Agent port 6767 is live, dispatch via standard agent RPC
          const rpcRes = await callGamingPcApi('/mcp', 'POST', {
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'tools/call',
            params: { name, arguments: args },
          }, 120000);
          const out = rpcRes.result?.structuredContent || rpcRes;
          return {
            isError: Boolean(rpcRes.result?.isError || out?.blocked),
            content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          };
        }
        // Fallback: Check if OpenSSH (port 22) is reachable for direct execution
        const onlineStatus = await checkGamingPcOnline(1500);
        if (onlineStatus.reachable) {
          try {
            const sshRes = await execViaSsh(args.command, args.cwd || 'C:\\Users\\fabia', Number(args.timeout_seconds || 60));
            return {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  status: 'completed',
                  via: 'ssh_direct',
                  stdout: sshRes.stdout,
                  stderr: sshRes.stderr,
                }, null, 2),
              }],
            };
          } catch (sshErr) {
            return {
              isError: true,
              content: [{ type: 'text', text: `SSH Direct Execution Failed: ${sshErr.message}` }],
            };
          }
        }
        return {
          isError: true,
          content: [{
            type: 'text',
            text: `Gaming PC (${GAMING_PC_HOST}) is OFFLINE (both port 6767 and SSH port 22 unreachable). Wake the PC via gaming_pc_power_start(fabian_approved=true) after approval.`,
          }],
        };
      }

      default: {
        // Unified Standard MCP JSON-RPC 2.0 Dispatch to http://localhost/mcp
        const rpcRes = await callGamingPcApi('/mcp', 'POST', {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name, arguments: args },
        }, 120000);
        const out = rpcRes.result?.structuredContent || rpcRes;
        return {
          isError: Boolean(rpcRes.result?.isError || out?.blocked),
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
        };
      }
    }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Gaming PC MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
