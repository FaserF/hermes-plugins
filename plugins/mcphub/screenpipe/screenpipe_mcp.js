#!/usr/bin/env node
/**
 * Screenpipe Desktop Intelligence MCP Server
 * Connects Hermes & Jarvis to the local Screenpipe service running on the Windows Gaming PC.
 * Exposes OCR screen text, audio transcripts, window titles, and recent timeline context.
 */

import http from 'http';
import readline from 'readline';

const SCREENPIPE_HOST = process.env.SCREENPIPE_HOST || 'example.invalid';
const SCREENPIPE_PORT = parseInt(process.env.SCREENPIPE_PORT || '3030', 10);
const FALLBACK_IP = process.env.SCREENPIPE_FALLBACK_IP || '192.168.1.58';

async function fetchScreenpipe(endpoint, params = {}) {
  const query = new URLSearchParams(params).toString();
  const path = query ? `${endpoint}?${query}` : endpoint;

  const tryRequest = (host) => {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: host,
          port: SCREENPIPE_PORT,
          path,
          method: 'GET',
          timeout: 4000,
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            try {
              if (res.statusCode >= 200 && res.statusCode < 300) {
                resolve(JSON.parse(data));
              } else {
                resolve({ error: `HTTP ${res.statusCode}: ${data}` });
              }
            } catch (e) {
              resolve({ error: `JSON Parse error: ${e.message}`, raw: data });
            }
          });
        }
      );
      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Connection timed out'));
      });
      req.end();
    });
  };

  try {
    return await tryRequest(SCREENPIPE_HOST);
  } catch (err) {
    try {
      return await tryRequest(FALLBACK_IP);
    } catch (fallbackErr) {
      return {
        offline: true,
        error: `Screenpipe is unreachable at ${SCREENPIPE_HOST}:${SCREENPIPE_PORT}. PC may be in standby or Screenpipe not running.`,
      };
    }
  }
}

const TOOLS = [
  {
    name: 'screenpipe_search',
    description: 'Search screen OCR text, audio transcripts, and app titles recorded by Screenpipe on Fabian-PC.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Search term or keyword (e.g., error message, website title, code snippet)' },
        content_type: { type: 'string', enum: ['all', 'ocr', 'audio'], default: 'all', description: 'Filter by screen OCR or audio' },
        limit: { type: 'number', default: 10, description: 'Maximum number of results to return' },
        app_name: { type: 'string', description: 'Filter by application name (e.g. Code, Chrome, Steam, Telegram)' },
      },
      required: ['q'],
    },
  },
  {
    name: 'screenpipe_recent_context',
    description: 'Get the most recent screen and audio activity from the Gaming PC to see what Fabian was doing recently.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', default: 8, description: 'Number of recent timeline frames to inspect' },
      },
    },
  },
  {
    name: 'screenpipe_status',
    description: 'Check if Screenpipe is online and capturing frames on Fabian-PC.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

async function handleToolCall(name, args) {
  if (name === 'screenpipe_status') {
    const health = await fetchScreenpipe('/health');
    return {
      content: [{ type: 'text', text: JSON.stringify(health, null, 2) }],
    };
  }

  if (name === 'screenpipe_search') {
    const params = {
      q: args.q,
      limit: String(args.limit || 10),
    };
    if (args.content_type && args.content_type !== 'all') {
      params.content_type = args.content_type;
    }
    if (args.app_name) {
      params.app_name = args.app_name;
    }
    const res = await fetchScreenpipe('/search', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === 'screenpipe_recent_context') {
    const params = {
      limit: String(args.limit || 8),
    };
    const res = await fetchScreenpipe('/search', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', async (line) => {
  if (!line.trim()) return;
  try {
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'screenpipe', version: '1.0.0' },
          },
        }) + '\n'
      );
    } else if (msg.method === 'tools/list') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools: TOOLS },
        }) + '\n'
      );
    } else if (msg.method === 'tools/call') {
      const toolRes = await handleToolCall(msg.params.name, msg.params.arguments || {});
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: toolRes,
        }) + '\n'
      );
    } else {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {},
        }) + '\n'
      );
    }
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: err.message },
      }) + '\n'
    );
  }
});
