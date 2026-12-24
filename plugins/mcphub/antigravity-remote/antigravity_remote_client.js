import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { execFile } from 'node:child_process';

const OMNIROUTE_URL = process.env.OMNIROUTE_URL || 'http://omniroute:20128';
const PASEO_HOST = process.env.PASEO_HOST || '127.0.0.1';
const PASEO_PORT = process.env.PASEO_PORT || '6767';
const PASEO_API_KEY = process.env.PASEO_API_KEY || 'REDACTED_API_KEY';
const AGY_BIN = process.env.AGY_BIN || '/opt/docker/stacks/paseo/home/.local/bin/agy';
const STATE_FILE = process.env.AGY_REMOTE_STATE_FILE || '/app/data/antigravity_remote_sessions.json';
export const REMOTE_WEB_URL = 'https://antigravity.google.com/remote';
export const CLOUDCODE_URL = 'https://cloudcode-pa.googleapis.com';

const DEFAULT_ACCOUNTS = [
  'fabianseitz98@gmail.com',
  'fmseitz98@gmail.com',
  'ftuerkiye@gmail.com',
  'reviewernetwork@gmail.com',
  'juzzorneding@gmail.com',
  'antigravitytst@gmail.com',
  'antgravitydev@gmail.com',
  'info.fseitz@gmail.com',
  'antigravitythomas@gmail.com',
  'agybernd@gmail.com',
  'seppagy@gmail.com',
];

export function loadJsonFile(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (err) {
    process.stderr.write(`[antigravity-remote] Failed to load ${filePath}: ${err.message}\n`);
  }
  return fallback;
}

export function saveJsonFile(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    process.stderr.write(`[antigravity-remote] Failed to save ${filePath}: ${err.message}\n`);
  }
}

export function loadSessions() {
  return loadJsonFile(STATE_FILE, { sessions: [] });
}

export function saveSessions(state) {
  saveJsonFile(STATE_FILE, state);
}

export function httpJson(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: options.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
        timeout: options.timeout || 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(data ? JSON.parse(data) : {});
          } catch {
            resolve({ raw: data, statusCode: res.statusCode });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

export async function getAgyAccounts() {
  try {
    const data = await httpJson(`${OMNIROUTE_URL}/api/providers`, { timeout: 6000 });
    const connections = Array.isArray(data) ? data : data.connections || data.providers || [];
    const agyConns = connections.filter(
      (c) => (c.provider || c.providerId || '').toLowerCase() === 'agy' && c.isActive !== false
    );
    if (agyConns.length > 0) {
      return agyConns.map((c, idx) => ({
        index: idx + 1,
        id: c.id || `agy-${idx + 1}`,
        name: c.name || c.email || `agy-account-${idx + 1}`,
        email: c.email || c.name || `account-${idx + 1}`,
        status: c.testStatus || 'active',
        dailyLimit: 100,
        quota5hRemainingPct: 100,
        quotaWeeklyRemainingPct: 100,
      }));
    }
  } catch (err) {
    process.stderr.write(`[antigravity-remote] OmniRoute query note: ${err.message}\n`);
  }
  return DEFAULT_ACCOUNTS.map((email, idx) => ({
    index: idx + 1,
    id: `agy-${idx + 1}`,
    name: email,
    email,
    status: 'active',
    dailyLimit: 100,
    quota5hRemainingPct: 100,
    quotaWeeklyRemainingPct: 100,
  }));
}

export function runAgyRemoteCli(args, timeoutMs = 45000) {
  return new Promise((resolve) => {
    const bin = fs.existsSync(AGY_BIN) ? AGY_BIN : 'agy';
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error ? error.code : 0,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim(),
        error: error ? error.message : null,
      });
    });
  });
}

export async function dispatchPaseoCloudSession({ title, prompt, repo, branch, account }) {
  try {
    const payload = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'create_agent',
        arguments: {
          title: `[Antigravity Remote] ${title}`.slice(0, 70),
          initialPrompt: `[Repository: ${repo} | Branch: ${branch} | Account: ${account}]\n\n${prompt}`,
          background: true,
          provider: 'opencode/omniroute/antigravity/flash-low',
          settings: { modeId: 'build' },
          labels: {
            role: 'code',
            orchestrator: 'antigravity-remote',
            repo,
            branch,
            account,
          },
        },
      },
    };
    let res;
    try {
      res = await httpJson(`http://${PASEO_HOST}:${PASEO_PORT}/_internal/mcp/agents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PASEO_API_KEY}`,
          Accept: 'application/json, text/event-stream',
        },
        body: payload,
        timeout: 12000,
      });
    } catch {
      res = await httpJson(`http://${PASEO_HOST}:${PASEO_PORT}/mcp/agents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PASEO_API_KEY}`,
          Accept: 'application/json, text/event-stream',
        },
        body: payload,
        timeout: 12000,
      });
    }
    const sc = res?.result?.structuredContent || res?.result || {};
    return sc.agentId || sc.id || null;
  } catch {
    return null;
  }
}
