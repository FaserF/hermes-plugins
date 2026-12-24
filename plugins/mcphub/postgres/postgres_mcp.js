import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import pg from 'pg';

const { Pool } = pg;

function readHostEnv(key) {
  for (const p of ['/host/opt/docker/stacks/jarvis/.env', '/opt/docker/stacks/jarvis/.env']) {
    try {
      if (!fs.existsSync(p)) continue;
      for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq > 0 && line.slice(0, eq).trim() === key) {
          return line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        }
      }
    } catch {
      // ignore fallback read errors
    }
  }
  return '';
}

const PG_HOST = process.env.PG_HOST || 'mcphub-postgres';
const PG_PORT = Number(process.env.PG_PORT || 5432);
const PG_USER = process.env.PG_USER || 'mcphub';
const PG_DATABASE = process.env.PG_DATABASE || 'hermes_memory';

function resolvePgPassword() {
  const candidate =
    process.env.PG_PASSWORD ||
    process.env.MCPHUB_POSTGRES_PASSWORD ||
    readHostEnv('MCPHUB_POSTGRES_PASSWORD') ||
    '';
  return String(candidate);
}

const pools = new Map();

function getPool(dbName = PG_DATABASE) {
  if (!pools.has(dbName)) {
    const pool = new Pool({
      host: PG_HOST,
      port: PG_PORT,
      user: PG_USER,
      password: resolvePgPassword(),
      database: dbName,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
    });
    pools.set(dbName, pool);
  }
  return pools.get(dbName);
}

const server = new Server(
  { name: 'postgres', version: '1.2.0' },
  { capabilities: { tools: {} } }
);

async function executeReadOnlyQuery(sql, params = [], dbName = PG_DATABASE) {
  const pool = getPool(dbName);
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY;');
    const res = await client.query(sql, params);
    await client.query('COMMIT;');
    return res.rows;
  } catch (err) {
    await client.query('ROLLBACK;').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'postgres_list_tables',
      description: 'List all tables, views, and schemas across connected PostgreSQL instances.',
      inputSchema: {
        type: 'object',
        properties: {
          schema: { type: 'string', description: 'Filter by schema name (default: all user schemas)' },
          database: { type: 'string', default: PG_DATABASE, description: 'Target database name' },
        },
      },
    },
    {
      name: 'postgres_query',
      description: 'Execute a read-only or diagnostic SQL query against PostgreSQL databases (enforces READ ONLY transaction).',
      inputSchema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'SQL query to execute (e.g. SELECT * FROM ... LIMIT 10)' },
          database: { type: 'string', default: PG_DATABASE, description: 'Target database name' },
        },
        required: ['sql'],
      },
    },
    {
      name: 'postgres_describe_table',
      description: 'Get column definitions and data types for a table.',
      inputSchema: {
        type: 'object',
        properties: {
          table_name: { type: 'string', description: 'Table name to describe' },
          schema: { type: 'string', default: 'public', description: 'Schema name' },
          database: { type: 'string', default: PG_DATABASE, description: 'Target database name' },
        },
        required: ['table_name'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    let result = null;
    switch (name) {
      case 'postgres_list_tables': {
        const db = String(args.database || PG_DATABASE);
        if (args.schema) {
          const sql = 'SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_schema, table_name;';
          result = await executeReadOnlyQuery(sql, [String(args.schema).trim()], db);
        } else {
          const sql = "SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name;";
          result = await executeReadOnlyQuery(sql, [], db);
        }
        break;
      }
      case 'postgres_query': {
        const sql = String(args.sql || '').trim();
        const db = String(args.database || PG_DATABASE);
        result = await executeReadOnlyQuery(sql, [], db);
        break;
      }
      case 'postgres_describe_table': {
        const tbl = String(args.table_name || '').trim();
        const schema = String(args.schema || 'public').trim();
        const db = String(args.database || PG_DATABASE);
        const sql = 'SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = $1 AND table_schema = $2 ORDER BY ordinal_position;';
        result = await executeReadOnlyQuery(sql, [tbl, schema], db);
        break;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Postgres MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
