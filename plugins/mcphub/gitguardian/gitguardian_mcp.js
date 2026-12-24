/**
 * GitGuardian Security & Secret Scanning MCP Server for Hermes & MCPHub.
 * Provides on-demand code scanning, secret detection, dashboard incident management,
 * and honeytoken inspection.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Fallback search paths for environment files across host and container
const ENV_CANDIDATES = [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../.env.secrets'),
  '/opt/docker/stacks/jarvis/.env',
  '/opt/docker/stacks/jarvis/data/hermes/.env',
  '/host/opt/docker/stacks/jarvis/.env'
];

function loadEnvFiles() {
  for (const envPath of ENV_CANDIDATES) {
    if (fs.existsSync(envPath)) {
      try {
        const raw = fs.readFileSync(envPath, 'utf8');
        for (const line of raw.split('\n')) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
            const idx = trimmed.indexOf('=');
            const k = trimmed.slice(0, idx).trim();
            let v = trimmed.slice(idx + 1).trim();
            if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
              v = v.slice(1, -1);
            }
            if (!process.env[k] && v) {
              process.env[k] = v;
            }
          }
        }
      } catch {
        // Ignore read errors
      }
    }
  }
}
loadEnvFiles();

const GITGUARDIAN_API_KEY = process.env.GITGUARDIAN_API_KEY || process.env.GITGUARDIAN_TOKEN || '';
const GITGUARDIAN_API_URL = (process.env.GITGUARDIAN_API_URL || 'https://api.gitguardian.com/v1').replace(/\/$/, '');

const server = new Server(
  { name: 'gitguardian', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Hermes-MCPHub-GitGuardian/1.0',
  };
  if (GITGUARDIAN_API_KEY) {
    headers['Authorization'] = `Token ${GITGUARDIAN_API_KEY}`;
  }
  return headers;
}

async function callGitGuardian(endpoint, options = {}) {
  if (!GITGUARDIAN_API_KEY) {
    throw new Error('GITGUARDIAN_API_KEY is not configured in environment or Infisical.');
  }

  const url = `${GITGUARDIAN_API_URL}${endpoint}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 20000);

  try {
    const res = await fetch(url, {
      ...options,
      headers: { ...getHeaders(), ...(options.headers || {}) },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`GitGuardian API error (${res.status}): ${errText.slice(0, 300)}`);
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
      name: 'gitguardian_health',
      description: 'Check connectivity to the GitGuardian API and verify authentication status without consuming rate quotas.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'gitguardian_scan_content',
      description: 'Scan code, config snippets, or text documents for exposed API keys, private tokens, passwords, and secrets before committing or deploying.',
      inputSchema: {
        type: 'object',
        properties: {
          document: {
            type: 'string',
            description: 'The code, configuration file, or text string to scan for secrets.',
          },
          filename: {
            type: 'string',
            description: 'Optional filename hint (e.g., ".env", "server.py", "config.yaml") to improve detector accuracy.',
          },
        },
        required: ['document'],
      },
    },
    {
      name: 'gitguardian_list_incidents',
      description: 'Retrieve detected secret leak incidents across repositories and workspaces from the GitGuardian dashboard.',
      inputSchema: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['TRIGGERED', 'ASSIGNED', 'RESOLVED', 'IGNORED'],
            description: 'Filter incidents by lifecycle status (default: TRIGGERED).',
          },
          severity: {
            type: 'string',
            enum: ['critical', 'high', 'medium', 'low', 'info'],
            description: 'Filter incidents by severity level.',
          },
          per_page: {
            type: 'number',
            description: 'Number of incident records to return (1-50, default: 15).',
          },
          cursor: {
            type: 'string',
            description: 'Pagination cursor for subsequent incident pages.',
          },
        },
      },
    },
    {
      name: 'gitguardian_get_incident',
      description: 'Get in-depth details of a specific secret incident by incident ID, including secret occurrences, commit hash, author, and detector info.',
      inputSchema: {
        type: 'object',
        properties: {
          incident_id: {
            type: 'number',
            description: 'Unique integer identifier of the incident.',
          },
        },
        required: ['incident_id'],
      },
    },
    {
      name: 'gitguardian_list_honeytokens',
      description: 'List active decoy credentials (honeytokens) deployed across environments and their alert triggers.',
      inputSchema: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: 'Optional filter by honeytoken status (e.g., "active", "triggered", "revoked").',
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'gitguardian_health': {
        const res = await callGitGuardian('/health', { method: 'GET' });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, status: 'authenticated', data: res }, null, 2),
            },
          ],
        };
      }

      case 'gitguardian_scan_content': {
        const doc = String(args.document || '');
        if (!doc) {
          throw new Error('document parameter is required for secret scanning');
        }

        const payload = args.filename ? [{ document: doc, filename: args.filename }] : { document: doc };
        const endpoint = args.filename ? '/multiscan' : '/scan';
        const res = await callGitGuardian(endpoint, {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        const detections = Array.isArray(res) ? res[0]?.policy_breaks || [] : res?.policy_breaks || [];
        const hasSecrets = detections.length > 0;

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: true,
                  has_secrets: hasSecrets,
                  detections_count: detections.length,
                  detections: detections.map((d) => ({
                    type: d.type,
                    detector_name: d.detector?.name || d.type,
                    validity: d.validity,
                    matches: (d.matches || []).map((m) => ({
                      type: m.type,
                      line_start: m.line_start,
                      line_end: m.line_end,
                    })),
                  })),
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'gitguardian_list_incidents': {
        const params = new URLSearchParams();
        if (args?.status) params.set('status', args.status);
        if (args?.severity) params.set('severity', args.severity);
        params.set('per_page', String(Math.min(Number(args?.per_page) || 15, 50)));
        if (args?.cursor) params.set('cursor', args.cursor);

        const qs = params.toString();
        const res = await callGitGuardian(`/incidents/secrets${qs ? `?${qs}` : ''}`, { method: 'GET' });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: true,
                  count: Array.isArray(res) ? res.length : 0,
                  incidents: res,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'gitguardian_get_incident': {
        const id = Number(args.incident_id);
        if (!id) throw new Error('incident_id must be a valid number');

        const res = await callGitGuardian(`/incidents/secrets/${id}`, { method: 'GET' });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, incident: res }, null, 2),
            },
          ],
        };
      }

      case 'gitguardian_list_honeytokens': {
        const params = new URLSearchParams();
        if (args?.status) params.set('status', args.status);
        const qs = params.toString();

        const res = await callGitGuardian(`/honeytokens${qs ? `?${qs}` : ''}`, { method: 'GET' });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, honeytokens: res }, null, 2),
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `GitGuardian MCP Error: ${err.message}`,
        },
      ],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Fatal error in GitGuardian MCP Server: ${err.message}\n`);
  process.exit(1);
});
