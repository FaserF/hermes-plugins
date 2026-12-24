import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvSecrets() {
  const secretsPath = path.resolve(__dirname, '../.env.secrets');
  if (fs.existsSync(secretsPath)) {
    try {
      const content = fs.readFileSync(secretsPath, 'utf8');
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
      // Ignore
    }
  }
}
loadEnvSecrets();

const LINKEDIN_ACCESS_TOKEN = process.env.LINKEDIN_ACCESS_TOKEN || '';

const server = new Server(
  { name: 'linkedin', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function callLinkedIn(endpoint, options = {}) {
  loadEnvSecrets();
  const token = process.env.LINKEDIN_ACCESS_TOKEN || LINKEDIN_ACCESS_TOKEN;
  if (!token || token === 'your_oauth_access_token') {
    throw new Error('LINKEDIN_ACCESS_TOKEN is not configured or not yet authorized in .env.secrets');
  }

  const url = endpoint.startsWith('http') ? endpoint : `https://api.linkedin.com${endpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
        ...options.headers,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 204) return { status: 'success' };
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`LinkedIn API error HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'linkedin_get_my_profile',
      description: 'Get authenticated user profile details from LinkedIn (name, email, sub/id, picture) using OpenID UserInfo endpoint.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'linkedin_create_post',
      description: 'Create a text post on the authenticated user LinkedIn feed. CRITICAL: Requires explicit fabian_approved=true confirmation before publishing!',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Post content / commentary text' },
          visibility: {
            type: 'string',
            enum: ['PUBLIC', 'CONNECTIONS'],
            default: 'PUBLIC',
            description: 'Post visibility (PUBLIC or CONNECTIONS)',
          },
          fabian_approved: {
            type: 'boolean',
            description: 'Must be true after Fabian confirms the post draft in Telegram.',
            default: false,
          },
        },
        required: ['text', 'fabian_approved'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    let result = null;

    switch (name) {
      case 'linkedin_get_my_profile': {
        result = await callLinkedIn('/v2/userinfo');
        break;
      }
      case 'linkedin_create_post': {
        if (!args.fabian_approved) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: '🛑 SAFETY_GATE: Publishing to LinkedIn requires explicit confirmation from Fabian. Pass fabian_approved=true after Fabian approves the post draft in Telegram.',
            }],
          };
        }
        const profile = await callLinkedIn('/v2/userinfo');
        const authorUrn = `urn:li:person:${profile.sub}`;
        const text = String(args.text || '').trim();
        const visibility = args.visibility === 'CONNECTIONS' ? 'CONNECTIONS' : 'PUBLIC';

        const payload = {
          author: authorUrn,
          lifecycleState: 'PUBLISHED',
          specificContent: {
            'com.linkedin.ugc.ShareContent': {
              shareCommentary: {
                text,
              },
              shareMediaCategory: 'NONE',
            },
          },
          visibility: {
            'com.linkedin.ugc.MemberNetworkVisibility': visibility,
          },
        };

        result = await callLinkedIn('/v2/ugcPosts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        break;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return {
      content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `LinkedIn MCP Error: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
