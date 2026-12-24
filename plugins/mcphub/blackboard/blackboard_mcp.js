import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import pg from 'pg';
import crypto from 'node:crypto';

const { Pool } = pg;

const PG_HOST = process.env.PGHOST || 'mcphub-postgres';
const PG_PORT = parseInt(process.env.PGPORT || '5432', 10);
const PG_USER = process.env.PGUSER || 'mcphub';
const PG_PASSWORD = process.env.PGPASSWORD || '';
const PG_DATABASE = process.env.PGDATABASE || 'blackboard';

const pool = new Pool({
  host: PG_HOST,
  port: PG_PORT,
  user: PG_USER,
  password: PG_PASSWORD,
  database: PG_DATABASE,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

const server = new Server(
  { name: 'blackboard', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'blackboard_post',
        description: 'Post an observation, task, architectural decision, or status update to the shared multi-agent fleet blackboard.',
        inputSchema: {
          type: 'object',
          properties: {
            agent_id: {
              type: 'string',
              description: 'Identifier of the posting agent (e.g. "hermes", "paseo", "antigravity", "jules", "pixel")',
            },
            topic: {
              type: 'string',
              description: 'Short headline or topic describing the item',
            },
            category: {
              type: 'string',
              enum: ['task', 'decision', 'finding', 'status', 'memory'],
              description: 'Classification of the item',
            },
            content: {
              type: 'string',
              description: 'Full message body, technical details, code snippet, or instruction',
            },
            priority: {
              type: 'number',
              description: 'Priority level from 0 (normal) to 10 (critical urgent)',
              default: 0,
            },
            metadata: {
              type: 'object',
              description: 'Optional structured metadata (e.g. branch, commit, container, node)',
            },
          },
          required: ['agent_id', 'topic', 'category', 'content'],
        },
      },
      {
        name: 'blackboard_list',
        description: 'List active entries from the shared multi-agent blackboard with filtering.',
        inputSchema: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['active', 'in_progress', 'done', 'archived', 'all'],
              default: 'active',
              description: 'Filter by item status',
            },
            category: {
              type: 'string',
              enum: ['task', 'decision', 'finding', 'status', 'memory'],
              description: 'Filter by item category',
            },
            agent_id: {
              type: 'string',
              description: 'Filter by posting agent ID',
            },
            limit: {
              type: 'number',
              default: 20,
              description: 'Maximum number of items to return (default 20, max 100)',
            },
          },
        },
      },
      {
        name: 'blackboard_query',
        description: 'Search across shared blackboard entries using full-text and semantic keyword ranking.',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Search query terms or keywords',
            },
            category: {
              type: 'string',
              description: 'Optional category filter',
            },
            limit: {
              type: 'number',
              default: 10,
              description: 'Max results to return',
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'blackboard_update',
        description: 'Update the lifecycle status of an entry on the shared blackboard.',
        inputSchema: {
          type: 'object',
          properties: {
            entry_id: {
              type: 'string',
              description: 'Unique ID of the blackboard entry',
            },
            status: {
              type: 'string',
              enum: ['active', 'in_progress', 'done', 'archived'],
              description: 'New status for the item',
            },
            agent_id: {
              type: 'string',
              description: 'Agent updating this item',
            },
            comment: {
              type: 'string',
              description: 'Optional update note or resolution description',
            },
          },
          required: ['entry_id', 'status', 'agent_id'],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const client = await pool.connect();

  try {
    if (name === 'blackboard_post') {
      const entryId = crypto.randomUUID();
      const meta = args.metadata ? JSON.stringify(args.metadata) : '{}';
      const prio = typeof args.priority === 'number' ? args.priority : 0;

      await client.query(
        `INSERT INTO agent_board (entry_id, agent_id, topic, category, content, metadata_json, priority, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'active', NOW(), NOW())`,
        [entryId, args.agent_id, args.topic, args.category, args.content, meta, prio]
      );

      await client.query(
        `INSERT INTO blackboard_events (entry_id, agent_id, action, payload, created_at)
         VALUES ($1, $2, 'created', $3::jsonb, NOW())`,
        [entryId, args.agent_id, JSON.stringify({ topic: args.topic, category: args.category })]
      );

      return {
        content: [{
          type: 'text',
          text: `📋 **Blackboard Entry Created:** \`${entryId}\`\n• **Topic:** ${args.topic}\n• **Category:** \`${args.category}\` (Priority: ${prio})\n• **Agent:** \`${args.agent_id}\`\n• **Status:** \`active\``,
        }],
      };
    }

    if (name === 'blackboard_list') {
      const status = args.status || 'active';
      const limit = Math.min(Math.max(1, args.limit || 20), 100);
      const conditions = [];
      const values = [];

      if (status !== 'all') {
        values.push(status);
        conditions.push(`status = $${values.length}`);
      }
      if (args.category) {
        values.push(args.category);
        conditions.push(`category = $${values.length}`);
      }
      if (args.agent_id) {
        values.push(args.agent_id);
        conditions.push(`agent_id = $${values.length}`);
      }

      values.push(limit);
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await client.query(
        `SELECT entry_id, agent_id, topic, category, content, status, priority, created_at, updated_at
         FROM agent_board ${whereClause}
         ORDER BY priority DESC, updated_at DESC
         LIMIT $${values.length}`,
        values
      );

      if (res.rows.length === 0) {
        return { content: [{ type: 'text', text: `📋 Blackboard has no entries matching filter: status=${status}` }] };
      }

      const lines = res.rows.map(r => {
        const timeStr = new Date(r.updated_at).toISOString().replace('T', ' ').slice(0, 19);
        return `• [${r.status.toUpperCase()}] **${r.topic}** (\`${r.entry_id.slice(0, 8)}\`)\n  Category: \`${r.category}\` | Agent: \`${r.agent_id}\` | Prio: ${r.priority} | Time: ${timeStr}\n  ${r.content.slice(0, 160)}${r.content.length > 160 ? '...' : ''}`;
      });

      return {
        content: [{
          type: 'text',
          text: `📋 **Blackboard Entries (${res.rows.length}):**\n\n${lines.join('\n\n')}`,
        }],
      };
    }

    if (name === 'blackboard_query') {
      const limit = Math.min(Math.max(1, args.limit || 10), 50);
      const res = await client.query(
        `SELECT entry_id, agent_id, topic, category, content, status, priority,
                ts_rank(to_tsvector('simple', content || ' ' || topic), websearch_to_tsquery('simple', $1)) as rank
         FROM agent_board
         WHERE to_tsvector('simple', content || ' ' || topic) @@ websearch_to_tsquery('simple', $1)
         ORDER BY rank DESC, priority DESC
         LIMIT $2`,
        [args.query, limit]
      );

      if (res.rows.length === 0) {
        return { content: [{ type: 'text', text: `🔍 No blackboard entries matched query: "${args.query}"` }] };
      }

      const lines = res.rows.map(r =>
        `• **${r.topic}** (\`${r.entry_id.slice(0, 8)}\`) [Score: ${Number(r.rank).toFixed(2)}]\n  Agent: \`${r.agent_id}\` | Status: \`${r.status}\` | Category: \`${r.category}\`\n  ${r.content.slice(0, 200)}`
      );

      return {
        content: [{
          type: 'text',
          text: `🔍 **Search Results for "${args.query}" (${res.rows.length}):**\n\n${lines.join('\n\n')}`,
        }],
      };
    }

    if (name === 'blackboard_update') {
      const { entry_id, status, agent_id, comment } = args;
      const currentRes = await client.query(
        `SELECT status, topic, category FROM agent_board WHERE entry_id = $1`,
        [entry_id]
      );

      if (currentRes.rowCount === 0) {
        throw new Error(`Blackboard entry not found: ${entry_id}`);
      }

      const oldStatus = currentRes.rows[0].status;
      const res = await client.query(
        `UPDATE agent_board
         SET status = $1, updated_at = NOW()
         WHERE entry_id = $2
         RETURNING topic, category`,
        [status, entry_id]
      );

      const item = res.rows[0];
      await client.query(
        `INSERT INTO blackboard_events (entry_id, agent_id, action, payload, created_at)
         VALUES ($1, $2, 'status_update', $3::jsonb, NOW())`,
        [entry_id, agent_id, JSON.stringify({ old_status: oldStatus, new_status: status, comment: comment || '' })]
      );

      return {
        content: [{
          type: 'text',
          text: `✅ **Blackboard Updated:** \`${entry_id.slice(0, 8)}\` — "${item.topic}"\n• New Status: \`${status}\`\n• Updated by: \`${agent_id}\`${comment ? `\n• Note: ${comment}` : ''}`,
        }],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } finally {
    client.release();
  }
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

run().catch((err) => {
  console.error('Fatal error in Blackboard MCP server:', err);
  process.exit(1);
});
