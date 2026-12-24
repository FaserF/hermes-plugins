import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

import { createHandlers } from './lib/hermes_mcp_handlers.js';
import { LEGACY_JARVIS_TOOLS } from './lib/hermes_mcp_tools.js';
import { readEnvKey } from './lib/pg_rag_fallback.js';

const execFileAsync = promisify(execFile);

const RAW_JARVIS_URL = (process.env.JARVIS_API_URL || 'http://jarvis-hub:8090').replace(/\/$/, '');
const JARVIS_API_URL = RAW_JARVIS_URL.includes('jarvis-core') ? 'http://jarvis-hub:8090' : RAW_JARVIS_URL;
const JARVIS_INTERNAL_SECRET = process.env.JARVIS_INTERNAL_SECRET || '';
const KOMODO_API_URL = (process.env.KOMODO_API_URL || 'http://localhost').replace(/\/$/, '');
const KOMODO_API_KEY = process.env.KOMODO_API_KEY || readEnvKey('KOMODO_API_KEY') || '';
const KOMODO_API_SECRET = process.env.KOMODO_API_SECRET || readEnvKey('KOMODO_API_SECRET') || '';
const HOST_ROOT = process.env.HOST_ROOT || '/host';

function getKomodoConfig() {
  return {
    jarvisStackId: process.env.JARVIS_STACK_ID || '6acbd534d1896f083b1d9a2f',
    komodoServerId: process.env.KOMODO_SERVER_ID || '6acbc9a65484fc3ba55521d3',
  };
}

function resolveHostPath(targetPath = '/') {
  const clean = String(targetPath || '/').trim();
  if (clean.startsWith('/host/') || clean === '/host') return path.posix.normalize(clean);
  const rel = clean.startsWith('/') ? clean.slice(1) : clean;
  return path.posix.join(HOST_ROOT, rel);
}

function getHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const token = process.env.HERMES_API_KEY || JARVIS_INTERNAL_SECRET || readEnvKey('HERMES_API_KEY');
  if (token) {
    h['Authorization'] = `Bearer ${token}`;
    h['X-Jarvis-Secret'] = token;
  }
  return h;
}

async function requestJarvis(urlPath, options = {}) {
  const url = `${JARVIS_API_URL}${urlPath}`;
  const headers = { ...getHeaders(), ...options.headers };
  const res = await fetch(url, {
    ...options,
    headers,
    signal: AbortSignal.timeout(options.timeoutMs || 20000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

async function executeKomodoAction(actionType, params = {}) {
  if (!KOMODO_API_KEY || !KOMODO_API_SECRET) {
    throw new Error('Komodo API credentials not configured.');
  }
  const res = await fetch(`${KOMODO_API_URL}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': KOMODO_API_KEY,
      'X-Api-Secret': KOMODO_API_SECRET,
    },
    body: JSON.stringify({ type: actionType, params }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Komodo API error HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  return res.json().catch(() => ({ status: 'ok' }));
}

const server = new Server(
  { name: 'jarvis', version: '2.0.0' },
  { capabilities: { tools: {} } }
);

const { handleToolCall } = createHandlers({
  requestJarvis,
  executeKomodoAction,
  resolveHostPath,
  execFileAsync,
  hostRoot: HOST_ROOT,
  getKomodoConfig,
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: LEGACY_JARVIS_TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (req) => handleToolCall(req.params.name, req.params.arguments || {}));

const transport = new StdioServerTransport();
await server.connect(transport);
