import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const CF_API_TOKEN = process.env.CF_API_TOKEN;
const CF_ZONE_ID = process.env.CF_ZONE_ID;
const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID;
if (!CF_ZONE_ID) {
  throw new Error('CF_ZONE_ID environment variable is missing.');
}
if (!CF_ACCOUNT_ID) {
  throw new Error('CF_ACCOUNT_ID environment variable is missing.');
}
const CF_BASE_URL = 'https://api.cloudflare.com/client/v4';

async function cfRequest(path, method = 'GET', body = null) {
  if (!CF_API_TOKEN) {
    throw new Error('CF_API_TOKEN environment variable is missing');
  }
  const headers = {
    'Authorization': `Bearer ${CF_API_TOKEN}`,
    'Content-Type': 'application/json',
  };
  const opts = { method, headers };
  if (body !== null) {
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${CF_BASE_URL}${path}`, opts);
  const data = await res.json();
  if (!res.ok || data.success === false) {
    const errMsg = (data.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || res.statusText;
    throw new Error(`Cloudflare API error (${res.status}): ${errMsg}`);
  }
  return data.result;
}

const server = new Server(
  { name: 'cloudflare', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'cf_list_dns_records',
      description: 'List DNS records in the example.invalid Cloudflare zone with optional name or type filter.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional full domain name filter (e.g. example.invalid)' },
          type: { type: 'string', description: 'Optional record type filter (e.g. A, AAAA, CNAME, TXT)' },
        },
      },
    },
    {
      name: 'cf_upsert_dns_record',
      description: 'Create or update a DNS record in example.invalid.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Full record name (e.g. example.invalid)' },
          type: { type: 'string', default: 'A', description: 'Record type (A, AAAA, CNAME, TXT)' },
          content: { type: 'string', description: 'Record content (IP address or target)' },
          proxied: { type: 'boolean', default: false, description: 'Whether Cloudflare proxy is enabled' },
          ttl: { type: 'number', default: 60, description: 'TTL in seconds (1 = auto, 60 = minimum for fast failover)' },
        },
        required: ['name', 'content'],
      },
    },
    {
      name: 'cf_switch_dns_target',
      description: 'Atomically switch example.invalid, example.invalid, and example.invalid to a target IPv4 address for instant DNS failover or recovery.',
      inputSchema: {
        type: 'object',
        properties: {
          target_ip: { type: 'string', description: 'Target IPv4 address (e.g. Mini-VM IP, 89.168.74.120 for Main OCI VM, or 94.140.14.14 for AdGuard)' },
          domains: {
            type: 'array',
            items: { type: 'string' },
            default: ['example.invalid', 'example.invalid', 'example.invalid'],
            description: 'DNS hostnames to switch',
          },
          ttl: { type: 'number', default: 60, description: 'TTL in seconds (default 60s for rapid failover)' },
        },
        required: ['target_ip'],
      },
    },
    {
      name: 'cf_delete_dns_record',
      description: 'Delete a DNS record by ID.',
      inputSchema: {
        type: 'object',
        properties: {
          record_id: { type: 'string', description: 'Cloudflare DNS record ID' },
        },
        required: ['record_id'],
      },
    },
    {
      name: 'cf_purge_cache',
      description: 'Purge Cloudflare edge cache for example.invalid.',
      inputSchema: {
        type: 'object',
        properties: {
          purge_everything: { type: 'boolean', default: true },
        },
      },
    },
  ],
}));

async function upsertRecord(name, type, content, proxied = false, ttl = 60) {
  const existing = await cfRequest(`/zones/${CF_ZONE_ID}/dns_records?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`);
  const payload = { name, type, content, proxied, ttl };
  if (Array.isArray(existing) && existing.length > 0) {
    const rec = existing[0];
    if (rec.content === content && rec.proxied === proxied && rec.ttl === ttl) {
      return { action: 'unchanged', id: rec.id, name, type, content, proxied, ttl };
    }
    const updated = await cfRequest(`/zones/${CF_ZONE_ID}/dns_records/${rec.id}`, 'PUT', payload);
    return { action: 'updated', id: updated.id, name: updated.name, type: updated.type, content: updated.content, previous: rec.content };
  }
  const created = await cfRequest(`/zones/${CF_ZONE_ID}/dns_records`, 'POST', payload);
  return { action: 'created', id: created.id, name: created.name, type: created.type, content: created.content };
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'cf_list_dns_records') {
      const params = new URLSearchParams({ per_page: '100' });
      if (args.name) params.set('name', args.name);
      if (args.type) params.set('type', args.type);
      const records = await cfRequest(`/zones/${CF_ZONE_ID}/dns_records?${params.toString()}`);
      const summary = records.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        content: r.content,
        proxied: r.proxied,
        ttl: r.ttl,
        modified_on: r.modified_on,
      }));
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }

    if (name === 'cf_upsert_dns_record') {
      const res = await upsertRecord(
        args.name,
        args.type || 'A',
        args.content,
        Boolean(args.proxied),
        Number(args.ttl || 60)
      );
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    if (name === 'cf_switch_dns_target') {
      const domains = Array.isArray(args.domains) && args.domains.length > 0
        ? args.domains
        : ['example.invalid', 'example.invalid', 'example.invalid'];
      const ttl = Number(args.ttl || 60);
      const results = [];
      for (const d of domains) {
        const res = await upsertRecord(d, 'A', args.target_ip, false, ttl);
        results.push(res);
      }
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ target_ip: args.target_ip, switched_at: new Date().toISOString(), results }, null, 2),
        }],
      };
    }

    if (name === 'cf_delete_dns_record') {
      const res = await cfRequest(`/zones/${CF_ZONE_ID}/dns_records/${args.record_id}`, 'DELETE');
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    if (name === 'cf_purge_cache') {
      const res = await cfRequest(`/zones/${CF_ZONE_ID}/purge_cache`, 'POST', { purge_everything: true });
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
