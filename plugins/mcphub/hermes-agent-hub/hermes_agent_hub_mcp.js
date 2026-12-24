import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createHandlers } from './lib/hermes_mcp_handlers.js';
import { readEnvKey } from './lib/pg_rag_fallback.js';
import { ALL_TOOLS, HERMES_RESOURCES, HERMES_SERVER_INSTRUCTIONS } from './lib/hermes_mcp_tools.js';

const execFileAsync = promisify(execFile);

const JARVIS_API_URL = (process.env.JARVIS_API_URL || 'http://jarvis-hub:8090').replace(/\/$/, '');
const JARVIS_INTERNAL_SECRET = process.env.JARVIS_INTERNAL_SECRET || '';
const KOMODO_API_URL = (process.env.KOMODO_API_URL || 'http://localhost').replace(/\/$/, '');
const KOMODO_API_KEY = process.env.KOMODO_API_KEY || '';
const KOMODO_API_SECRET = process.env.KOMODO_API_SECRET || '';
const HOST_ROOT = process.env.HOST_ROOT || '/host';

function getKomodoConfig() {
  const jarvisStackId = process.env.JARVIS_STACK_ID || '';
  const komodoServerId = process.env.KOMODO_SERVER_ID || '';
  if (!jarvisStackId || !komodoServerId) {
    throw new Error('JARVIS_STACK_ID and KOMODO_SERVER_ID environment variables are required for Komodo actions.');
  }
  return { jarvisStackId, komodoServerId };
}

function resolveHostPath(targetPath = '/') {
  const clean = String(targetPath || '/').trim();
  if (clean.startsWith('/host/') || clean === '/host') {
    return path.posix.normalize(clean);
  }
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
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 25000);

  try {
    const res = await fetch(url, { ...options, headers, signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json') ? res.json() : res.text();
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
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
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Komodo API error HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  return res.json().catch(() => ({ status: 'ok' }));
}

export function createHermesMcpServer() {
  const server = new Server(
    { name: 'hermes-agent-hub', version: '2.0.0' },
    {
      capabilities: { tools: {}, resources: {} },
      instructions: HERMES_SERVER_INSTRUCTIONS,
    }
  );

  const { handleToolCall, handleReadResource } = createHandlers({
    requestJarvis,
    executeKomodoAction,
    resolveHostPath,
    execFileAsync,
    hostRoot: HOST_ROOT,
    getKomodoConfig,
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ALL_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => handleToolCall(req.params.name, req.params.arguments || {}));
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: HERMES_RESOURCES }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => handleReadResource(req.params.uri));

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const server = createHermesMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
