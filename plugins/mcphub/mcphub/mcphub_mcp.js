import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { readEnvKey } from './lib/pg_rag_fallback.js';

const MCPHUB_API_URL = process.env.MCPHUB_API_URL || 'http://127.0.0.1:3000/api';
const MCPHUB_TOKEN = readEnvKey('MCPHUB_TOKEN') || process.env.MCPHUB_TOKEN || '';

const server = new Server(
  { name: 'mcphub', version: '1.2.0' },
  { capabilities: { tools: {} } }
);

function getHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (MCPHUB_TOKEN) {
    h['Authorization'] = `Bearer ${MCPHUB_TOKEN}`;
  }
  return h;
}

async function requestMcpHub(path, options = {}) {
  const url = `${MCPHUB_API_URL}${path}`;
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

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'mcphub_discover_tools',
      description: 'On-Demand Tool Discovery (Zero-Token Bloat): Bilingual (DE/EN) weighted alias search across all enabled MCPHub servers (60+ servers, 1,600+ tools). Demotes destructive delete tools unless explicitly requested. Returns compact tool names, 1-line descriptions, and required args.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keyword or natural DE/EN phrase (e.g. "licht", "rechnung", "container logs", "passwort", "pr", "dns")' },
          server: { type: 'string', description: 'Optional: Filter by specific MCP server name (e.g. "komodo", "home-assistant", "paperless", "paseo")' },
          limit: { type: 'number', default: 10, description: 'Maximum tools to return (default: 10)' },
        },
      },
    },
    {
      name: 'mcphub_call_tool',
      description: 'On-Demand Tool Execution: Execute ANY tool on ANY enabled MCPHub server by its exact tool name (from mcphub_discover_tools) without loading all tool schemas into context.',
      inputSchema: {
        type: 'object',
        properties: {
          tool_name: { type: 'string', description: 'Exact tool name from mcphub_discover_tools (e.g. "komodo-komodo_stack_list" or "jarvis-jarvis_get_status")' },
          arguments: { type: 'object', description: 'JSON arguments object to pass to the tool', default: {} },
        },
        required: ['tool_name'],
      },
    },
    {
      name: 'mcphub_list_servers',
      description: 'List all registered MCP servers in MCPHub with connection status, transport type, enabled flag, and tool count.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'mcphub_get_server',
      description: 'Get full configuration and tool list for a specific MCP server in MCPHub.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the MCP server (e.g. playwright, jarvis, paseo, komodo)' },
        },
        required: ['name'],
      },
    },
    {
      name: 'mcphub_create_server',
      description: 'Register and start a new MCP server in MCPHub (supports stdio, sse, streamable-http, openapi).',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Unique identifier for the new MCP server' },
          type: { type: 'string', enum: ['stdio', 'sse', 'streamable-http', 'openapi'], description: 'Transport type' },
          url: { type: 'string', description: 'Endpoint URL (for sse / streamable-http / openapi)' },
          command: { type: 'string', description: 'Executable command (for stdio, e.g. node, npx, python)' },
          args: { type: 'array', items: { type: 'string' }, description: 'Command-line arguments (for stdio)' },
          env: { type: 'object', description: 'Environment variables key-value map (for stdio)' },
          headers: { type: 'object', description: 'HTTP headers key-value map (for streamable-http / sse)' },
          description: { type: 'string', description: 'Human-readable description of the server' },
          enabled: { type: 'boolean', default: true },
        },
        required: ['name', 'type'],
      },
    },
    {
      name: 'mcphub_update_server',
      description: 'Update configuration (URL, args, env, headers, transport type, description) of an existing MCP server and hot-reload it.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Existing server name to update' },
          config: {
            type: 'object',
            description: 'Complete or partial server config object (type, url, command, args, env, headers, enabled, description). If partial, existing fields are merged automatically.',
          },
        },
        required: ['name', 'config'],
      },
    },
    {
      name: 'mcphub_reload_server',
      description: 'Hot-reload/reconnect a specific MCP server in MCPHub without restarting the container.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Server name to reload' },
        },
        required: ['name'],
      },
    },
    {
      name: 'mcphub_toggle_server',
      description: 'Enable or disable an MCP server in MCPHub.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Server name' },
          enabled: { type: 'boolean', description: 'True to enable, false to disable' },
        },
        required: ['name', 'enabled'],
      },
    },
    {
      name: 'mcphub_delete_server',
      description: 'Delete/unregister an MCP server from MCPHub (protected core servers jarvis and mcphub cannot be deleted).',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Server name to remove' },
        },
        required: ['name'],
      },
    },
    {
      name: 'mcphub_toggle_tool',
      description: 'Enable or disable a specific tool on an MCP server.',
      inputSchema: {
        type: 'object',
        properties: {
          server_name: { type: 'string', description: 'MCP server name' },
          tool_name: { type: 'string', description: 'Tool name' },
          enabled: { type: 'boolean', description: 'True to enable, false to disable' },
        },
        required: ['server_name', 'tool_name', 'enabled'],
      },
    },
    {
      name: 'mcphub_get_logs',
      description: 'Retrieve recent MCPHub application and upstream MCP server logs.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 50, description: 'Number of recent log entries to return' },
        },
      },
    },
    {
      name: 'mcphub_clear_cache',
      description: 'Clear MCPHub internal tool/embedding caches.',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'mcphub_discover_tools': {
        const res = await requestMcpHub('/servers');
        const list = Array.isArray(res.data) ? res.data : [];
        const q = String(args.query || '').toLowerCase().trim();
        const srvFilter = String(args.server || '').toLowerCase().trim();
        const limit = Math.min(Number(args.limit || 10), 40);

        const ALIAS_MAP = {
          licht: ['light', 'lamp', 'ha_call_service'],
          lampe: ['light', 'lamp', 'ha_call_service'],
          stehlampe: ['light', 'lamp', 'ha_call_service'],
          heizung: ['climate', 'thermostat', 'ha_call_service'],
          temperatur: ['temperature', 'ha_get_state'],
          rollo: ['cover', 'ha_call_service'],
          rechnung: ['paperless', 'invoice', 'search_documents'],
          vertrag: ['paperless', 'contract', 'search_documents'],
          steuer: ['paperless', 'tax', 'search_documents'],
          drucken: ['printer', 'print'],
          scannen: ['printer', 'scan'],
          mail: ['gmail', 'email', 'm365', 'outlook'],
          email: ['gmail', 'email', 'm365', 'outlook'],
          passwort: ['vaultwarden', 'password', 'login'],
          '2fa': ['totp', 'vaultwarden'],
          container: ['komodo', 'docker'],
          logs: ['logs', 'komodo'],
          wlan: ['openwrt', 'wireless', 'dhcp'],
          dns: ['shielddns', 'cloudflare', 'dns'],
          aktie: ['trading212', 'finance', 'stock', 'quote'],
          depot: ['trading212', 'portfolio'],
          akku: ['cevlon', 'battery', 'vitals'],
          handy: ['cevlon'],
          adb: ['cevlon'],
          android: ['cevlon'],
          pixel: ['cevlon'],
          wohnzimmer: ['cevlon'],
          'virtual-android': ['cevlon'],
          screenshot: ['cevlon'],
          apk: ['cevlon'],
          tv: ['cevlon'],
          sms: ['cevlon'],
          logcat: ['cevlon'],
          jarvis: ['cevlon'],
          hermes: ['cevlon'],
          rag: ['cevlon'],
          memory: ['cevlon'],
          kanban: ['cevlon'],
          cron: ['cevlon'],
          qa: ['cevlon'],
          e2e: ['cevlon'],
          notiz: ['obsidian', 'google-keep', 'note'],
          einkaufsliste: ['google-keep', 'todo'],
          suche: ['searxng', 'search', 'tavily'],
          doku: ['context7', 'docs'],
          docs: ['context7', 'query-docs'],
          pr: ['pull_request', 'github'],
        };
        const rawTokens = q ? q.split(/\s+/).filter(Boolean) : [];
        const expanded = new Set(rawTokens);
        for (const tok of rawTokens) {
          for (const syn of ALIAS_MAP[tok] || []) expanded.add(syn);
        }
        const wantsDelete = /(delete|remove|trash|purge|lösch|loesch|entfern|leeren|shutdown|ausschalt)/.test(q);
        const scored = [];

        for (const s of list) {
          if (s.enabled === false) continue;
          const sName = String(s.name || '').toLowerCase();
          if (srvFilter && sName !== srvFilter) continue;
          const sDesc = String(s.description || s.config?.description || '').toLowerCase();
          const tools = Array.isArray(s.tools) ? s.tools : [];
          for (const t of tools) {
            if (t.enabled === false) continue;
            const tName = String(t.name || '');
            const tNameL = tName.toLowerCase();
            const tDesc = String(t.description || '');
            const tDescL = tDesc.toLowerCase();
            let score = 0;
            if (!rawTokens.length) {
              score = 1;
            } else {
              for (const tok of expanded) {
                const isOrig = rawTokens.includes(tok);
                const w = isOrig ? 2 : 1;
                if (tNameL.includes(tok)) score += 4 * w;
                if (sName.includes(tok)) score += 3 * w;
                if (tDescL.includes(tok)) score += 2 * w;
                if (sDesc.includes(tok)) score += 1 * w;
              }
            }
            if (score <= 0) continue;
            if (tDescL.includes('[primary')) score += 3;
            if (!wantsDelete && (tDescL.includes('[destructive') || /delete_|empty_trash|clear_query_logs/.test(tNameL))) {
              score -= 6;
            }
            if (score <= 0) continue;
            const reqFields = t.inputSchema?.required || [];
            const props = Object.keys(t.inputSchema?.properties || {});
            scored.push({
              score,
              text: `• **${tName}** (\`${s.name}\`) — ${tDesc.slice(0, 140)}\n  Args: \`${props.slice(0, 8).join(', ') || 'none'}\` (Req: \`${reqFields.join(', ') || 'none'}\`)`,
            });
          }
        }

        scored.sort((a, b) => b.score - a.score);
        const matches = scored.slice(0, limit).map((m) => m.text);
        if (!matches.length) {
          return { content: [{ type: 'text', text: `No tools found for query='${q}' server='${srvFilter}'.` }] };
        }
        return {
          content: [{
            type: 'text',
            text: `**Found ${matches.length} MCP tools (call via \`mcphub_call_tool\`):**\n\n` + matches.join('\n'),
          }],
        };
      }

      case 'mcphub_call_tool': {
        const toolName = String(args.tool_name || '').trim();
        if (!toolName) throw new Error('tool_name is required');
        const toolArgs = args.arguments || {};
        const res = await requestMcpHub(`/tools/call/${encodeURIComponent(toolName)}`, {
          method: 'POST',
          body: JSON.stringify(toolArgs),
          timeoutMs: 30000,
        });
        if (res && Array.isArray(res.content)) {
          return res;
        }
        return {
          content: [{ type: 'text', text: typeof res === 'string' ? res : JSON.stringify(res, null, 2) }],
        };
      }

      case 'mcphub_list_servers': {
        const res = await requestMcpHub('/servers');
        const list = Array.isArray(res.data) ? res.data : [];
        const lines = list.map((s) => {
          const tCount = Array.isArray(s.tools) ? s.tools.length : 0;
          const errStr = s.error ? ` | ❌ Error: ${s.error}` : '';
          return `• **${s.name}** (${s.config?.type || 'stdio'}) — Status: \`${s.status}\` | Enabled: \`${s.enabled !== false}\` | Tools: ${tCount}${errStr}`;
        });
        return {
          content: [{ type: 'text', text: `🌐 **MCPHub Servers (${list.length}):**\n` + lines.join('\n') }],
        };
      }

      case 'mcphub_get_server': {
        const res = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}`);
        return {
          content: [{ type: 'text', text: JSON.stringify(res.data || res, null, 2) }],
        };
      }

      case 'mcphub_create_server': {
        const config = {
          type: args.type,
          enabled: args.enabled !== undefined ? Boolean(args.enabled) : true,
        };
        if (args.url) config.url = args.url;
        if (args.command) config.command = args.command;
        if (args.args) config.args = args.args;
        if (args.env) config.env = args.env;
        if (args.headers) config.headers = args.headers;
        if (args.description) config.description = args.description;

        const res = await requestMcpHub('/servers', {
          method: 'POST',
          body: JSON.stringify({ name: args.name, config }),
        });
        return {
          content: [{ type: 'text', text: `✅ MCP Server '${args.name}' erstellt: ${res.message || 'OK'}` }],
        };
      }

      case 'mcphub_update_server': {
        const current = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}`);
        const existingCfg = current?.data?.config || {};
        const mergedConfig = { ...existingCfg, ...(args.config || {}) };
        const res = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}`, {
          method: 'PUT',
          body: JSON.stringify({ config: mergedConfig }),
        });
        return {
          content: [{ type: 'text', text: `✅ MCP Server '${args.name}' aktualisiert & neu geladen: ${res.message || 'OK'}` }],
        };
      }

      case 'mcphub_reload_server': {
        const res = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}/reload`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        return {
          content: [{ type: 'text', text: `🔄 ${res.message || `Server '${args.name}' reloaded.`}` }],
        };
      }

      case 'mcphub_toggle_server': {
        const res = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}/toggle`, {
          method: 'POST',
          body: JSON.stringify({ enabled: Boolean(args.enabled) }),
        });
        return {
          content: [{ type: 'text', text: `⚙️ Server '${args.name}' enabled=${Boolean(args.enabled)}: ${res.message || 'OK'}` }],
        };
      }

      case 'mcphub_delete_server': {
        if (['jarvis', 'mcphub'].includes(String(args.name).toLowerCase())) {
          throw new Error(`Safety guard: Core server '${args.name}' cannot be deleted.`);
        }
        const res = await requestMcpHub(`/servers/${encodeURIComponent(args.name)}`, {
          method: 'DELETE',
        });
        return {
          content: [{ type: 'text', text: `🗑️ Server '${args.name}' gelöscht: ${res.message || 'OK'}` }],
        };
      }

      case 'mcphub_toggle_tool': {
        const res = await requestMcpHub(
          `/servers/${encodeURIComponent(args.server_name)}/tools/${encodeURIComponent(args.tool_name)}/toggle`,
          {
            method: 'POST',
            body: JSON.stringify({ enabled: Boolean(args.enabled) }),
          }
        );
        return {
          content: [{ type: 'text', text: `🔧 Tool '${args.tool_name}' auf '${args.server_name}' enabled=${Boolean(args.enabled)}: ${res.message || 'OK'}` }],
        };
      }

      case 'mcphub_get_logs': {
        const limit = args.limit || 50;
        const res = await requestMcpHub('/logs');
        const logs = Array.isArray(res.data) ? res.data.slice(-limit) : [];
        const lines = logs.map((l) => `[${l.timestamp || ''}] [${l.level || 'INFO'}] ${l.message || JSON.stringify(l)}`);
        return {
          content: [{ type: 'text', text: lines.join('\n') || 'Keine Logs vorhanden.' }],
        };
      }

      case 'mcphub_clear_cache': {
        const res = await requestMcpHub('/cache/clear', { method: 'POST', body: JSON.stringify({}) });
        return {
          content: [{ type: 'text', text: `🧹 Cache geleert: ${res.message || 'OK'}` }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `MCPHub MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
