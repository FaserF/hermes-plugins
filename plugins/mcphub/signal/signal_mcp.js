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
      // Ignore read errors
    }
  }
}
loadEnvSecrets();

const SIGNAL_API_BASE = process.env.SIGNAL_API_BASE || 'http://localhost';

const server = new Server(
  { name: 'signal', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function requestSignal(endpoint, options = {}) {
  const url = `${SIGNAL_API_BASE}${endpoint}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Signal API error HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return await res.json();
    }
    return await res.text();
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

async function getRegisteredAccounts() {
  try {
    const accounts = await requestSignal('/v1/accounts');
    return Array.isArray(accounts) ? accounts : [];
  } catch {
    return [];
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'signal_status',
        description: 'Check Signal CLI service health, version, registered phone accounts, and pairing status.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'signal_get_pairing_link',
        description: 'Get the QR pairing URL and instructions to link a Signal phone app as a secondary device.',
        inputSchema: {
          type: 'object',
          properties: {
            device_name: {
              type: 'string',
              description: 'Optional device name to show in Signal Linked Devices (default: Jarvis-Signal).',
            },
          },
        },
      },
      {
        name: 'signal_send_message',
        description: 'Send a Signal text message to a recipient phone number or group. CRITICAL: Sending messages requires explicit fabian_approved=true confirmation!',
        inputSchema: {
          type: 'object',
          properties: {
            recipient: {
              type: 'string',
              description: 'Recipient phone number in E.164 format (e.g. +491701234567) or group ID.',
            },
            message: {
              type: 'string',
              description: 'The text message to send.',
            },
            account: {
              type: 'string',
              description: 'Optional sender account number if multiple accounts are registered.',
            },
            fabian_approved: {
              type: 'boolean',
              description: 'Must be true after Fabian confirms the message draft and recipient.',
              default: false,
            },
          },
          required: ['recipient', 'message', 'fabian_approved'],
        },
      },
      {
        name: 'signal_receive_messages',
        description: 'Receive pending incoming Signal messages for the registered account.',
        inputSchema: {
          type: 'object',
          properties: {
            account: {
              type: 'string',
              description: 'Optional account phone number to receive messages for. Defaults to primary linked account.',
            },
            timeout: {
              type: 'number',
              description: 'Optional polling timeout in seconds (default: 5).',
            },
          },
        },
      },
      {
        name: 'signal_list_groups',
        description: 'List all Signal groups that the linked account belongs to.',
        inputSchema: {
          type: 'object',
          properties: {
            account: {
              type: 'string',
              description: 'Optional account phone number.',
            },
          },
        },
      },
      {
        name: 'signal_list_contacts',
        description: 'List known contacts for the linked Signal account.',
        inputSchema: {
          type: 'object',
          properties: {
            account: {
              type: 'string',
              description: 'Optional account phone number.',
            },
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case 'signal_status': {
        const about = await requestSignal('/v1/about');
        const accounts = await getRegisteredAccounts();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  service: 'Signal CLI REST API',
                  mode: about.mode,
                  version: about.version,
                  linked_accounts_count: accounts.length,
                  accounts,
                  is_paired: accounts.length > 0,
                  pairing_url: accounts.length === 0 ? `${SIGNAL_API_BASE}/v1/qrcodelink?device_name=Jarvis-Signal` : null,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'signal_get_pairing_link': {
        const deviceName = encodeURIComponent(args.device_name || 'Jarvis-Signal');
        const qrUrl = `${SIGNAL_API_BASE}/v1/qrcodelink?device_name=${deviceName}`;
        const accounts = await getRegisteredAccounts();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  pairing_url: qrUrl,
                  is_already_paired: accounts.length > 0,
                  registered_accounts: accounts,
                  instructions: [
                    '1. Open the pairing URL in your browser to view the QR code: ' + qrUrl,
                    '2. On your phone, open Signal -> Settings -> Linked Devices -> Tap Link New Device / (+)',
                    '3. Scan the QR code displayed in the browser.',
                    '4. Once scanned, run signal_status to confirm your linked phone number appears.'
                  ]
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'signal_send_message': {
        if (!args.fabian_approved) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: '🛑 SAFETY_GATE: Sending Signal messages requires explicit confirmation from Fabian. Pass fabian_approved=true after Fabian approves the message draft and recipient in Telegram.',
            }],
          };
        }
        const accounts = await getRegisteredAccounts();
        const account = args.account || accounts[0];
        if (!account) {
          throw new Error('No registered Signal account found. Please pair Signal first via signal_get_pairing_link.');
        }

        const isGroup = args.recipient.startsWith('group.') || args.recipient.length > 25;
        const payload = {
          message: args.message,
          number: account,
          recipients: [args.recipient],
        };

        const res = await requestSignal('/v2/send', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ success: true, response: res }, null, 2),
            },
          ],
        };
      }

      case 'signal_receive_messages': {
        const accounts = await getRegisteredAccounts();
        const account = args.account || accounts[0];
        if (!account) {
          throw new Error('No registered Signal account found. Please pair Signal first via signal_get_pairing_link.');
        }

        const timeout = args.timeout || 5;
        const messages = await requestSignal(`/v1/receive/${encodeURIComponent(account)}?timeout=${timeout}`);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(messages, null, 2),
            },
          ],
        };
      }

      case 'signal_list_groups': {
        const accounts = await getRegisteredAccounts();
        const account = args.account || accounts[0];
        if (!account) {
          throw new Error('No registered Signal account found. Please pair Signal first.');
        }

        const groups = await requestSignal(`/v1/groups/${encodeURIComponent(account)}`);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(groups, null, 2),
            },
          ],
        };
      }

      case 'signal_list_contacts': {
        const accounts = await getRegisteredAccounts();
        const account = args.account || accounts[0];
        if (!account) {
          throw new Error('No registered Signal account found. Please pair Signal first.');
        }

        const contacts = await requestSignal(`/v1/contacts/${encodeURIComponent(account)}`);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(contacts, null, 2),
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      isError: true,
    };
  }
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

run().catch((error) => {
  console.error('Fatal error running Signal MCP server:', error);
  process.exit(1);
});
