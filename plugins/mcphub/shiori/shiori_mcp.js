#!/usr/bin/env node
/**
 * Shiori Knowledge & Read-Later Bookmark MCP Server
 * Connects Hermes to the self-hosted Shiori bookmark & archival engine.
 * Allows saving links, fetching archived articles, adding tags, and querying the personal library.
 */

import http from 'http';
import readline from 'readline';

const SHIORI_HOST = process.env.SHIORI_HOST || 'shiori';
const SHIORI_PORT = parseInt(process.env.SHIORI_PORT || '8080', 10);
const SHIORI_KEY = process.env.SHIORI_KEY || 'jarvis-shiori-session';

async function requestShiori(path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: SHIORI_HOST,
        port: SHIORI_PORT,
        path: `/api${path}`,
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Id': SHIORI_KEY,
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
        timeout: 8000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(JSON.parse(data || '{}'));
            } else {
              resolve({ error: `Shiori HTTP ${res.statusCode}: ${data}` });
            }
          } catch (e) {
            resolve({ error: `Parse error: ${e.message}`, raw: data });
          }
        });
      }
    );
    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Shiori request timed out'));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

const TOOLS = [
  {
    name: 'shiori_save_bookmark',
    description: 'Save an article or webpage URL into Shiori read-later knowledge base with automatic offline archiving.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to archive and save' },
        title: { type: 'string', description: 'Optional custom title' },
        excerpt: { type: 'string', description: 'Optional summary or notes' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags to organize the bookmark (e.g. ["ai", "homelab", "finance"])' },
      },
      required: ['url'],
    },
  },
  {
    name: 'shiori_search_bookmarks',
    description: 'Search through saved articles, bookmarks, and full-text archived web content.',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: 'Keyword to search titles, content, and excerpts' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Filter by tags' },
        limit: { type: 'number', default: 10, description: 'Number of results to return' },
      },
    },
  },
];

async function handleToolCall(name, args) {
  if (name === 'shiori_save_bookmark') {
    const payload = {
      url: args.url,
      title: args.title || '',
      excerpt: args.excerpt || '',
      tags: (args.tags || []).map((t) => ({ name: t })),
      create_archive: true,
    };
    const res = await requestShiori('/bookmarks', 'POST', payload);
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === 'shiori_search_bookmarks') {
    const query = args.keyword ? `?keyword=${encodeURIComponent(args.keyword)}` : '';
    const res = await requestShiori(`/bookmarks${query}`, 'GET');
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
            serverInfo: { name: 'shiori', version: '1.0.0' },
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
