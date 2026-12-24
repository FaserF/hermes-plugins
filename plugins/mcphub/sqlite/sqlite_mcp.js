import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';

const KNOWN_DATABASES = {
  rag: '/host/opt/docker/stacks/jarvis/data/hermes/knowledge/rag_memory.db',
  hermes_state: '/host/opt/docker/stacks/jarvis/data/hermes/state.db',
  executions: '/host/opt/docker/stacks/jarvis/data/hermes/executions.db',
  kanban: '/host/opt/docker/stacks/jarvis/data/hermes/kanban.db',
  projects: '/host/opt/docker/stacks/jarvis/data/hermes/projects.db',
  jarvis_hub: '/host/opt/docker/stacks/jarvis/data/jarvis.db',
  omniroute: '/opt/docker/stacks/jarvis/data/omniroute/storage.sqlite',
  shielddns_queries: '/host/opt/docker/data/shielddns_data/queries.db',
  radarr: '/host/opt/docker/data/media-config/radarr/radarr.db',
  sonarr: '/host/opt/docker/data/media-config/sonarr/sonarr.db',
  prowlarr: '/host/opt/docker/data/media-config/prowlarr/prowlarr.db',
  maintainerr: '/host/opt/docker/data/media-config/maintainerr/maintainerr.sqlite',
  alist: '/host/opt/docker/data/cloud-storage/alist/data.db',
};

const server = new Server(
  { name: 'sqlite', version: '1.3.0' },
  { capabilities: { tools: {} } }
);

function resolveDbPath(nameOrPath) {
  if (!nameOrPath) return KNOWN_DATABASES.rag;
  const key = String(nameOrPath).toLowerCase().trim();
  const target = KNOWN_DATABASES[key] || String(nameOrPath).trim();
  if (fs.existsSync(target)) return target;
  if (target.startsWith('/host/')) {
    const stripped = target.slice(5);
    if (fs.existsSync(stripped)) return stripped;
    return target;
  }
  if (target.startsWith('/')) {
    const hosted = `/host${target}`;
    if (fs.existsSync(hosted)) return hosted;
    return hosted;
  }
  return target;
}

function safeCopy(src, dst) {
  try {
    const data = fs.readFileSync(src);
    if (fs.existsSync(dst)) {
      try { fs.unlinkSync(dst); } catch {}
    }
    fs.writeFileSync(dst, data);
  } catch (e) {
    throw new Error(`Failed to clone SQLite database from ${src} to ${dst}: ${e.message}`);
  }
}

function openSafeDb(rawPath) {
  const srcPath = resolveDbPath(rawPath);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Database file does not exist: ${srcPath}`);
  }
  const hash = crypto.createHash('md5').update(srcPath).digest('hex');
  const tmpPath = `/tmp/mcp_sqlite_${hash}.db`;

  const srcStat = fs.statSync(srcPath);
  const walPath = `${srcPath}-wal`;
  const shmPath = `${srcPath}-shm`;
  const walStat = fs.existsSync(walPath) ? fs.statSync(walPath) : null;
  const latestSrcMtime = Math.max(srcStat.mtimeMs, walStat ? walStat.mtimeMs : 0);

  let shouldCopy = true;
  if (fs.existsSync(tmpPath)) {
    const tmpStat = fs.statSync(tmpPath);
    if (tmpStat.mtimeMs >= latestSrcMtime) {
      shouldCopy = false;
    }
  }
  if (shouldCopy) {
    safeCopy(srcPath, tmpPath);
    if (walStat) {
      safeCopy(walPath, `${tmpPath}-wal`);
    } else if (fs.existsSync(`${tmpPath}-wal`)) {
      try { fs.unlinkSync(`${tmpPath}-wal`); } catch {}
    }
    if (fs.existsSync(shmPath)) {
      safeCopy(shmPath, `${tmpPath}-shm`);
    } else if (fs.existsSync(`${tmpPath}-shm`)) {
      try { fs.unlinkSync(`${tmpPath}-shm`); } catch {}
    }
  }
  return new Database(tmpPath, { readonly: true, fileMustExist: true });
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'sqlite_list_known_databases',
      description: 'List all registered SQLite databases across homelab, agent hub, OmniRoute, media stacks, and DNS.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'sqlite_list_tables',
      description: 'List all tables and views in an SQLite database.',
      inputSchema: {
        type: 'object',
        properties: {
          database: {
            type: 'string',
            description: 'Known key (rag, hermes_state, executions, kanban, projects, jarvis_hub, omniroute, shielddns_queries, radarr, sonarr, prowlarr, maintainerr, alist) or path',
            default: 'rag',
          },
        },
      },
    },
    {
      name: 'sqlite_query',
      description: 'Execute a read-only SELECT query against an SQLite database.',
      inputSchema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'SQL SELECT query to execute' },
          database: { type: 'string', description: 'Known database key or absolute path', default: 'rag' },
        },
        required: ['sql'],
      },
    },
    {
      name: 'sqlite_describe_table',
      description: 'Inspect table schema definition (columns, types, nullability, defaults).',
      inputSchema: {
        type: 'object',
        properties: {
          table_name: { type: 'string', description: 'Table name to describe' },
          database: { type: 'string', description: 'Database key or path', default: 'rag' },
        },
        required: ['table_name'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'sqlite_list_known_databases': {
        const list = [];
        for (const [k, p] of Object.entries(KNOWN_DATABASES)) {
          const resolved = resolveDbPath(p);
          let exists = false;
          let size = 0;
          try {
            const st = fs.statSync(resolved);
            exists = true;
            size = st.size;
          } catch {}
          list.push({ key: k, path: p, resolved_path: resolved, accessible: exists, size_bytes: size });
        }
        return { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] };
      }

      case 'sqlite_list_tables': {
        const db = openSafeDb(args.database);
        try {
          const rows = db.prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
          return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
        } finally {
          db.close();
        }
      }

      case 'sqlite_query': {
        const sql = String(args.sql || '').trim();
        if (!/^(SELECT|WITH|EXPLAIN|PRAGMA)\b/i.test(sql)) {
          throw new Error('Only read-only queries (SELECT, WITH, EXPLAIN, PRAGMA) are allowed.');
        }
        const db = openSafeDb(args.database);
        try {
          const rows = db.prepare(sql).all();
          return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
        } finally {
          db.close();
        }
      }

      case 'sqlite_describe_table': {
        const tbl = String(args.table_name || '').trim();
        const db = openSafeDb(args.database);
        try {
          const rows = db.prepare(`PRAGMA table_info("${tbl.replace(/"/g, '""')}")`).all();
          return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }] };
        } finally {
          db.close();
        }
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `SQLite MCP Error: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
