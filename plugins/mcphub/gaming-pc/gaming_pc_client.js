import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { callHomeAssistantTool as baseCallHa } from './shared/ha_rpc.js';

const execFileAsync = promisify(execFile);

export const GAMING_PC_HOST = process.env.GAMING_PC_HOST || 'example.invalid';
export const GAMING_PC_FALLBACK_HOST = process.env.GAMING_PC_FALLBACK_HOST || '127.0.0.1';
export const GAMING_PC_PORT = Number(process.env.GAMING_PC_PORT || '6767');
export const GAMING_PC_SSH_PORT = Number(process.env.GAMING_PC_SSH_PORT || '22');
const HA_MCP_URL = process.env.HA_MCP_URL;
if (!HA_MCP_URL) {
  throw new Error('HA_MCP_URL environment variable is missing.');
}
export const HA_DESK_POWER_BOOLEAN = process.env.HA_DESK_POWER_BOOLEAN || 'input_boolean.fabian_pc_strom';
export const HA_DESK_SWITCH = process.env.HA_DESK_SWITCH || 'switch.fabian_schreibtisch';
export const HA_DESK_POWER_SENSOR = process.env.HA_DESK_POWER_SENSOR || 'sensor.steckerleiste_samuel_energy_power';
export const HA_OPENWRT_WOL_BUTTON = process.env.HA_OPENWRT_WOL_BUTTON || 'button.fabian_pc_lan_wake_on_lan';

export function checkTcpPort(host, port, timeoutMs = 2500) {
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

export async function checkGamingPcOnline(timeoutMs = 1500) {
  const sshPrimary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_SSH_PORT, timeoutMs);
  if (sshPrimary.reachable) return { reachable: true, host: GAMING_PC_HOST, port: GAMING_PC_SSH_PORT, isSsh: true };
  const sshFallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_SSH_PORT, timeoutMs);
  if (sshFallback.reachable) return { reachable: true, host: GAMING_PC_FALLBACK_HOST, port: GAMING_PC_SSH_PORT, isSsh: true };

  const agentPrimary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_PORT, timeoutMs);
  if (agentPrimary.reachable) return { reachable: true, host: GAMING_PC_HOST, port: GAMING_PC_PORT, isAgent: true };
  const agentFallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_PORT, timeoutMs);
  if (agentFallback.reachable) return { reachable: true, host: GAMING_PC_FALLBACK_HOST, port: GAMING_PC_PORT, isAgent: true };

  return { reachable: false, host: GAMING_PC_HOST };
}

export async function getReachableGamingHost() {
  const primary = await checkTcpPort(GAMING_PC_HOST, GAMING_PC_PORT, 1500);
  if (primary.reachable) return GAMING_PC_HOST;
  const fallback = await checkTcpPort(GAMING_PC_FALLBACK_HOST, GAMING_PC_PORT, 1500);
  if (fallback.reachable) return GAMING_PC_FALLBACK_HOST;
  return null;
}

export async function execViaSsh(cmd, cwd = 'C:\\Users\\fabia', timeoutSec = 60) {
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

export async function callHomeAssistantTool(toolName, toolArgs) {
  return await baseCallHa(HA_MCP_URL, toolName, toolArgs);
}

export async function startGamingPcViaHaAndOpenWrt(maxWaitSec = 35) {
  const onlineCheck = await checkGamingPcOnline(1500);
  if (onlineCheck.reachable) {
    return { alreadyOnline: true, host: onlineCheck.host, port: onlineCheck.port, elapsedSec: 0 };
  }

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

  await new Promise((r) => setTimeout(r, 3000));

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

export async function callGamingPcApi(pathname, method = 'GET', body = null, timeoutMs = 60000) {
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
