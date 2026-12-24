import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvSecrets() {
  const candidates = [
    path.resolve(__dirname, '../.env.secrets'),
    path.resolve(__dirname, '.env.secrets'),
    path.resolve(__dirname, '../.env'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
            const idx = trimmed.indexOf('=');
            const key = trimmed.slice(0, idx).trim();
            const val = trimmed.slice(idx + 1).trim();
            if (!process.env[key] && val) {
              process.env[key] = val;
            }
          }
        }
      } catch {
        // ignore read error
      }
    }
  }
}
loadEnvSecrets();

const ROCKETCHAT_URL = (process.env.ROCKETCHAT_URL || 'https://chat.eidolf.de').replace(/\/+$/, '');
const ROCKETCHAT_USER_ID = process.env.ROCKETCHAT_USER_ID || '';
const ROCKETCHAT_TOKEN = process.env.ROCKETCHAT_TOKEN || '';

const server = new Server(
  { name: 'rocketchat', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

function getHeaders() {
  if (!ROCKETCHAT_USER_ID || !ROCKETCHAT_TOKEN) {
    throw new Error('ROCKETCHAT_USER_ID or ROCKETCHAT_TOKEN not configured in .env.secrets');
  }
  return {
    'X-User-Id': ROCKETCHAT_USER_ID,
    'X-Auth-Token': ROCKETCHAT_TOKEN,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };
}

async function apiRequest(endpoint, options = {}) {
  const url = `${ROCKETCHAT_URL}/api/v1${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 20000);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { ...getHeaders(), ...(options.headers || {}) },
    });
    clearTimeout(timeoutId);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = data?.error || data?.message || `HTTP ${res.status}`;
      throw new Error(`Rocket.Chat API error: ${err}`);
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

let cachedRooms = null;
let lastRoomsFetch = 0;

async function getSubscriptions(force = false) {
  const now = Date.now();
  if (!force && cachedRooms && (now - lastRoomsFetch < 30000)) {
    return cachedRooms;
  }
  const data = await apiRequest('/subscriptions.get');
  cachedRooms = Array.isArray(data.update) ? data.update : [];
  lastRoomsFetch = now;
  return cachedRooms;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'rocketchat_get_profile',
      description: 'Get profile information of the currently authenticated Rocket.Chat user.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'rocketchat_list_rooms',
      description: 'List all joined Rocket.Chat rooms (public channels, private groups, direct chats) with room IDs, names, unread counts, and types.',
      inputSchema: {
        type: 'object',
        properties: {
          type_filter: {
            type: 'string',
            enum: ['all', 'channel', 'group', 'direct'],
            default: 'all',
            description: 'Filter rooms: "channel" (public c), "group" (private p), "direct" (1:1 chat d), or "all"',
          },
        },
      },
    },
    {
      name: 'rocketchat_get_history',
      description: 'Fetch recent message history from a Rocket.Chat room. Can specify roomId directly or room name.',
      inputSchema: {
        type: 'object',
        properties: {
          room: {
            type: 'string',
            description: 'Room ID (e.g. "GENERAL" or 17-char ID) or room name (e.g. "general", "eidolf")',
          },
          count: {
            type: 'number',
            default: 25,
            description: 'Number of recent messages to retrieve (default: 25, max: 100)',
          },
        },
        required: ['room'],
      },
    },
    {
      name: 'rocketchat_post_message',
      description: 'Send a message to a Rocket.Chat channel, group, or direct chat. SAFETY: Fabian must confirm before external messages are sent.',
      inputSchema: {
        type: 'object',
        properties: {
          room: {
            type: 'string',
            description: 'Target room ID or room name (e.g. "general", "eidolf")',
          },
          text: {
            type: 'string',
            description: 'Message body to post (markdown supported)',
          },
          confirm: {
            type: 'boolean',
            description: 'Explicit user confirmation flag. Must be true to dispatch message.',
            default: false,
          },
        },
        required: ['room', 'text', 'confirm'],
      },
    },
    {
      name: 'rocketchat_search_messages',
      description: 'Search messages in a specific Rocket.Chat room by keyword or phrase.',
      inputSchema: {
        type: 'object',
        properties: {
          room: {
            type: 'string',
            description: 'Room ID or room name to search within',
          },
          query: {
            type: 'string',
            description: 'Search string',
          },
        },
        required: ['room', 'query'],
      },
    },
    {
      name: 'rocketchat_get_user_info',
      description: 'Get information about a specific Rocket.Chat user by username or userId.',
      inputSchema: {
        type: 'object',
        properties: {
          username: { type: 'string', description: 'Rocket.Chat username' },
          userId: { type: 'string', description: 'Rocket.Chat userId' },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case 'rocketchat_get_profile': {
        const data = await apiRequest('/me');
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              userId: data._id,
              username: data.username,
              name: data.name,
              status: data.status,
              statusText: data.statusText || '',
              emails: data.emails || [],
              roles: data.roles || [],
            }, null, 2),
          }],
        };
      }

      case 'rocketchat_list_rooms': {
        const subs = await getSubscriptions(true);
        const filter = args.type_filter || 'all';
        const typeMap = { channel: 'c', group: 'p', direct: 'd' };
        const targetType = typeMap[filter];

        const filtered = subs.filter((s) => !targetType || s.t === targetType);
        const typeLabels = { c: 'Channel', p: 'Private Group', d: 'Direct' };

        const summary = filtered.map((s) => ({
          roomId: s.rid,
          name: s.name || s.fname || s.rid,
          type: typeLabels[s.t] || s.t,
          unread: s.unread || 0,
          open: s.open,
          alert: s.alert || false,
        }));

        const lines = summary.map((r) =>
          `• **${r.name}** (\`${r.roomId}\`) [${r.type}] — Unread: ${r.unread}${r.alert ? ' 🔔' : ''}`
        );

        return {
          content: [{
            type: 'text',
            text: `💬 **Rocket.Chat Rooms (${summary.length}):**\n\n` + lines.join('\n'),
          }],
        };
      }

      case 'rocketchat_get_history': {
        const roomInput = String(args.room || '').trim();
        if (!roomInput) throw new Error('room is required');
        const count = Math.min(Number(args.count || 25), 100);

        const subs = await getSubscriptions();
        const target = subs.find(
          (s) => s.rid === roomInput || (s.name && s.name.toLowerCase() === roomInput.toLowerCase()) || (s.fname && s.fname.toLowerCase() === roomInput.toLowerCase())
        );

        const rid = target ? target.rid : roomInput;
        const rtype = target ? target.t : null;

        // Try determined history endpoint or fallback sequentially
        const endpoints = [];
        if (rtype === 'c') endpoints.push('/channels.history');
        else if (rtype === 'p') endpoints.push('/groups.history');
        else if (rtype === 'd') endpoints.push('/im.history');
        else endpoints.push('/groups.history', '/channels.history', '/im.history');

        let messages = null;
        let lastErr = null;
        for (const ep of endpoints) {
          try {
            const data = await apiRequest(`${ep}?roomId=${encodeURIComponent(rid)}&count=${count}`);
            if (data.success && Array.isArray(data.messages)) {
              messages = data.messages;
              break;
            }
          } catch (e) {
            lastErr = e;
          }
        }

        if (!messages) {
          throw new Error(`Failed to load history for room ${roomInput}: ${lastErr?.message || 'Room not found or no access'}`);
        }

        const roomName = target ? (target.name || target.fname || rid) : rid;
        const formatted = messages.reverse().map((m) => {
          const ts = m.ts ? new Date(m.ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
          const author = m.u?.username || m.u?.name || 'unknown';
          return `[${ts}] **${author}**: ${m.msg || (m.attachments ? '[Attachment]' : '')}`;
        });

        return {
          content: [{
            type: 'text',
            text: `📜 **History for #${roomName} (${formatted.length} messages):**\n\n` + (formatted.join('\n') || '_No messages in history._'),
          }],
        };
      }

      case 'rocketchat_post_message': {
        if (!args.confirm) {
          return {
            content: [{
              type: 'text',
              text: `⚠️ **Confirmation Required:** Safety gate blocked outgoing message. Please set \`confirm: true\` after user approval.\nTarget Room: \`${args.room}\`\nDraft Text:\n> ${args.text}`,
            }],
          };
        }

        const roomInput = String(args.room || '').trim();
        const subs = await getSubscriptions();
        const target = subs.find(
          (s) => s.rid === roomInput || (s.name && s.name.toLowerCase() === roomInput.toLowerCase()) || (s.fname && s.fname.toLowerCase() === roomInput.toLowerCase())
        );
        const rid = target ? target.rid : roomInput;

        const data = await apiRequest('/chat.postMessage', {
          method: 'POST',
          body: JSON.stringify({
            roomId: rid,
            text: String(args.text || ''),
          }),
        });

        return {
          content: [{
            type: 'text',
            text: `✅ Message sent to #${target ? (target.name || target.fname) : rid} (ID: \`${data.message?._id}\`).`,
          }],
        };
      }

      case 'rocketchat_search_messages': {
        const roomInput = String(args.room || '').trim();
        const q = String(args.query || '').trim();
        if (!q) throw new Error('query is required');

        const subs = await getSubscriptions();
        const target = subs.find(
          (s) => s.rid === roomInput || (s.name && s.name.toLowerCase() === roomInput.toLowerCase()) || (s.fname && s.fname.toLowerCase() === roomInput.toLowerCase())
        );
        const rid = target ? target.rid : roomInput;

        const data = await apiRequest(`/chat.search?roomId=${encodeURIComponent(rid)}&searchText=${encodeURIComponent(q)}`);
        const msgs = Array.isArray(data.messages) ? data.messages : [];
        const lines = msgs.map((m) => {
          const ts = m.ts ? new Date(m.ts).toISOString().slice(0, 16) : '';
          return `• [${ts}] **${m.u?.username || 'unknown'}**: ${m.msg}`;
        });

        return {
          content: [{
            type: 'text',
            text: `🔍 **Search Results for "${q}" in #${target ? (target.name || target.fname) : rid} (${msgs.length}):**\n\n` + (lines.join('\n') || '_No matches found._'),
          }],
        };
      }

      case 'rocketchat_get_user_info': {
        const param = args.userId ? `userId=${encodeURIComponent(args.userId)}` : args.username ? `username=${encodeURIComponent(args.username)}` : '';
        if (!param) throw new Error('Either userId or username must be provided');
        const data = await apiRequest(`/users.info?${param}`);
        const u = data.user || {};
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              userId: u._id,
              username: u.username,
              name: u.name,
              status: u.status,
              roles: u.roles,
              active: u.active,
              utcOffset: u.utcOffset,
            }, null, 2),
          }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Rocket.Chat MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
