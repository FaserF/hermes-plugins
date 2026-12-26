/**
 * Environment-configured fleet node registry, Paseo MCP caller, SSH & WoL helpers.
 * Zero hardcoded private hostnames, IPs, or credentials.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';

function parseNodesEnv() {
  const raw = (process.env.FLEET_NODES_JSON || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (err) {
      process.stderr.write(`[compute-workers] Invalid FLEET_NODES_JSON: ${err.message}\n`);
    }
  }
  return {
    oracle: {
      label: 'Primary VM',
      paseoUrl: process.env.PASEO_SERVER_URL || '',
      paseoKey: process.env.PASEO_API_KEY || process.env.PASEO_PASSWORD || '',
      sshHost: process.env.ORACLE_SSH_HOST || 'oracle-vm',
      defaultWorkspace: process.env.ORACLE_WORKSPACE || '/workspace',
      notes: 'Always-on ARM64 control plane.',
    },
    dell: {
      label: 'Build Worker',
      paseoUrl: process.env.DELL_PASEO_URL || '',
      paseoKey: process.env.PASEO_API_KEY || process.env.PASEO_PASSWORD || '',
      sshHost: process.env.DELL_SSH_HOST || 'dell',
      defaultWorkspace: process.env.DELL_WORKSPACE || '/root/GitHub',
      notes: 'On-demand DinD build & test worker.',
    },
    ha: {
      label: 'Home Assistant',
      paseoUrl: process.env.HA_PASEO_URL || '',
      paseoKey: process.env.HA_PASEO_API_KEY || process.env.PASEO_API_KEY || '',
      sshHost: process.env.HA_SSH_HOST || 'ha-paseo',
      defaultWorkspace: '/config',
      notes: 'Home Assistant host.',
    },
    lenovo: {
      label: 'Notebook Worker',
      paseoUrl: process.env.PASEO_LENOVO_URL || '',
      paseoKey: process.env.NOTEBOOK_PASEO_API_KEY || process.env.PASEO_API_KEY || '',
      sshHost: process.env.NOTEBOOK_SSH_HOST || 'notebook',
      defaultWorkspace: process.env.NOTEBOOK_WORKSPACE || '',
      notes: 'Optional Windows notebook worker.',
    },
    gaming: {
      label: 'Gaming Workstation',
      paseoUrl: process.env.GAMING_PASEO_URL || '',
      paseoKey: process.env.GAMING_PASEO_API_KEY || '',
      sshHost: process.env.GAMING_SSH_HOST || '',
      defaultWorkspace: '',
      requireApproval: true,
      notes: 'Requires explicit owner approval before wake/exec.',
    },
  };
}

export const NODES = parseNodesEnv();
export const ALL_NODE_KEYS = Object.keys(NODES);
export const DEFAULT_NODE = process.env.DEFAULT_COMPUTE_NODE || 'oracle';

const ALIASES = {
  primary: 'oracle',
  'oracle-vm': 'oracle',
  worker: 'dell',
  'build-worker': 'dell',
  'dell-worker': 'dell',
  notebook: 'lenovo',
  latitude: 'lenovo',
  'latitude-worker': 'lenovo',
  'home-assistant': 'ha',
  'gaming-pc': 'gaming',
};

export function normalizeNodeKey(raw) {
  const key = String(raw || DEFAULT_NODE).trim().toLowerCase();
  return ALIASES[key] || key;
}

export function httpRequestJson(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: options.method || 'GET',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        timeout: options.timeout || 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          const line = data.split('\n').find((l) => l.startsWith('data:')) || data;
          const raw = line.startsWith('data:') ? line.slice(5).trim() : line;
          try {
            const parsed = raw ? JSON.parse(raw) : {};
            if (res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
            else resolve(parsed);
          } catch {
            if (res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
            else resolve({ raw, statusCode: res.statusCode });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    if (options.body) req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    req.end();
  });
}

export async function callPaseo(nodeKey, toolName, args = {}, timeoutMs = 20000) {
  const key = normalizeNodeKey(nodeKey);
  const node = NODES[key];
  if (!node?.paseoUrl) throw new Error(`Paseo URL not configured for node "${key}".`);
  const base = node.paseoUrl.replace(/\/+$/, '');
  const headers = {
    Accept: 'application/json, text/event-stream',
    ...(node.paseoKey ? { Authorization: `Bearer ${node.paseoKey}` } : {}),
  };
  const payload = {
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: { name: toolName, arguments: args },
  };
  try {
    const res = await httpRequestJson(`${base}/_internal/mcp/agents`, { method: 'POST', headers, body: payload, timeout: timeoutMs });
    return res?.result ?? res;
  } catch {
    const res = await httpRequestJson(`${base}/mcp/agents`, { method: 'POST', headers, body: payload, timeout: timeoutMs });
    return res?.result ?? res;
  }
}

export async function callJulesMcp() {
  throw new Error('Google Jules has been sunsetted; use Antigravity Headless or Paseo workers instead.');
}

export function sshExec(command, timeoutSec = 60, cwd = '', hostAlias = '') {
  const host = hostAlias || process.env.DELL_SSH_HOST || 'dell';
  const wrapped = cwd ? `cd ${JSON.stringify(cwd)} && ${command}` : command;
  return new Promise((resolve) => {
    execFile(
      'ssh',
      ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', host, wrapped],
      { timeout: Math.max(5, Number(timeoutSec || 60)) * 1000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
        });
      }
    );
  });
}

export async function bestSshHost(nodeKey) {
  const node = NODES[normalizeNodeKey(nodeKey)];
  if (!node?.sshHost) return null;
  const res = await sshExec('true', 8, '', node.sshHost);
  return res.ok ? node.sshHost : null;
}

export async function fireWol() {
  const haUrl = (process.env.HA_URL || process.env.HASS_URL || '').replace(/\/+$/, '');
  const haToken = process.env.HA_TOKEN || process.env.HASS_TOKEN || '';
  const service = process.env.DELL_WOL_SERVICE || 'button.press';
  const entityId = process.env.DELL_WOL_ENTITY_ID || '';
  if (!haUrl || !haToken || !entityId) return { ok: false, error: 'HA_URL, HA_TOKEN, or DELL_WOL_ENTITY_ID missing' };
  const [domain, svc] = service.split('.', 2);
  await httpRequestJson(`${haUrl}/api/services/${domain}/${svc}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${haToken}` },
    body: { entity_id: entityId },
    timeout: 10000,
  });
  return { ok: true };
}

export async function ensureDellOnline(waitSec = 90, inhibitMin = 60) {
  const host = await bestSshHost('dell');
  if (host) {
    await sshExec(`/usr/local/bin/inhibit-shutdown ${Number(inhibitMin || 60)} 2>/dev/null || true`, 8, '', host);
    return { alreadyOnline: true, woke: false, elapsedSec: 0 };
  }
  const start = Date.now();
  await fireWol().catch(() => {});
  const deadline = start + Math.max(5, Number(waitSec || 90)) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const h = await bestSshHost('dell');
    if (h) {
      await sshExec(`/usr/local/bin/inhibit-shutdown ${Number(inhibitMin || 60)} 2>/dev/null || true`, 8, '', h);
      return { alreadyOnline: false, woke: true, elapsedSec: Math.round((Date.now() - start) / 1000) };
    }
  }
  return { alreadyOnline: false, woke: false, elapsedSec: Math.round((Date.now() - start) / 1000) };
}

export async function probeNodeLoad(nodeKey) {
  const key = normalizeNodeKey(nodeKey);
  const node = NODES[key] || { label: key, notes: 'Unconfigured node.' };
  if (node.requireApproval && !node.paseoUrl) {
    return {
      node: key,
      label: node.label,
      power: 'approval_gated',
      paseoReachable: false,
      loadLevel: 'OFFLINE_APPROVAL_REQUIRED',
      loadSummary: 'Requires explicit owner approval.',
      notes: node.notes || '',
    };
  }
  let paseoReachable = false;
  if (node.paseoUrl) {
    try {
      await httpRequestJson(`${node.paseoUrl.replace(/\/+$/, '')}/api/health`, { timeout: 5000 });
      paseoReachable = true;
    } catch {
      paseoReachable = false;
    }
  }
  return {
    node: key,
    label: node.label,
    power: paseoReachable ? 'online' : 'unreachable',
    paseoReachable,
    loadLevel: paseoReachable ? 'LOW' : 'UNREACHABLE',
    loadSummary: paseoReachable ? 'Ready' : 'Health probe failed or unconfigured',
    notes: node.notes || '',
  };
}

export function taskSizeAdvice(loadLevel) {
  if (loadLevel === 'LOW') return 'Safe for small, medium, and large tasks.';
  if (loadLevel === 'MEDIUM') return 'Prefer small/medium tasks.';
  if (loadLevel === 'HIGH') return 'Avoid heavy builds; route to another node.';
  return 'Node unavailable or approval required.';
}

export async function controlOnDemandStack(action = 'status', stack = '') {
  const baseUrl = (process.env.HERMES_API_URL || '').replace(/\/+$/, '');
  if (!baseUrl) return { ok: false, error: 'HERMES_API_URL not configured', action, stack };
  return await httpRequestJson(`${baseUrl}/api/plugins/faserf-agy-suite/fleet`, { timeout: 8000 });
}
