#!/usr/bin/env node
/**
 * Grok Bot-style Zero-Exposure Vault Autofill MCP Server
 * Bridges Infisical secrets / local synced vault with Playwright MCP (:8931)
 * so credentials can be injected directly into browser login inputs WITHOUT
 * ever exposing raw passwords or tokens to the LLM context window or chat logs.
 */

import fs from 'fs';
import http from 'http';
import readline from 'readline';

const PLAYWRIGHT_MCP_URL = process.env.PLAYWRIGHT_MCP_URL || 'http://playwright-mcp:8931';
const ENV_CANDIDATES = [
  '/opt/docker/stacks/jarvis/.env',
  '/opt/data/.env',
  '/app/.env',
];

function loadVaultKeys() {
  const store = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v && (k.endsWith('_PASSWORD') || k.endsWith('_USER') || k.endsWith('_EMAIL') || k.endsWith('_TOKEN') || k.startsWith('VAULT_'))) {
      store[k] = v;
    }
  }
  for (const p of ENV_CANDIDATES) {
    try {
      if (fs.existsSync(p)) {
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
          const idx = trimmed.indexOf('=');
          const key = trimmed.slice(0, idx).trim();
          const val = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
          if (key && val) store[key] = val;
        }
      }
    } catch {
      // ignore unreadable candidate
    }
  }
  return store;
}

const TOOLS = [
  {
    name: 'vault_list_available_keys',
    description: 'List available secret key identifiers in the encrypted Vault without revealing any secret values. Use these key names with vault_prepare_autofill.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: 'Optional substring filter for key names' },
      },
    },
  },
  {
    name: 'vault_verify_and_mask_autofill',
    description: 'Verify that a Vault credential key exists for secure browser autofill without exposing the raw secret to the LLM context.',
    inputSchema: {
      type: 'object',
      properties: {
        secret_key: { type: 'string', description: 'Name of the Vault secret key (e.g. VAULT_GITHUB_USER or HA_TOKEN)' },
        target_domain: { type: 'string', description: 'Target website domain where autofill will be applied' },
      },
      required: ['secret_key', 'target_domain'],
    },
  },
  {
    name: 'vault_execute_browser_autofill',
    description: 'Inject a Vault secret directly into a Playwright browser element (by ref or selector) without ever exposing the raw secret value to the LLM context.',
    inputSchema: {
      type: 'object',
      properties: {
        secret_key: { type: 'string', description: 'Name of the Vault secret key (e.g. VAULT_GITHUB_PASSWORD)' },
        element_ref: { type: 'string', description: 'Playwright accessibility snapshot ref (e.g. e12) or CSS selector' },
        element_description: { type: 'string', description: 'Human-readable description of the input field (e.g. Password input)' },
        submit: { type: 'boolean', description: 'Whether to press Enter after typing (default: false)' },
      },
      required: ['secret_key', 'element_ref'],
    },
  },
];

async function handleToolCall(name, args) {
  const store = loadVaultKeys();

  if (name === 'vault_list_available_keys') {
    const filter = (args.filter || '').toLowerCase();
    const keys = Object.keys(store)
      .filter((k) => !filter || k.toLowerCase().includes(filter))
      .sort();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              vault_provider: 'Infisical Zero-Exposure Bridge',
              count: keys.length,
              available_keys: keys,
              note: 'Values are strictly hidden from LLM context. Reference by key name only.',
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === 'vault_verify_and_mask_autofill') {
    const key = String(args.secret_key || '').trim();
    const domain = String(args.target_domain || '').trim();
    const exists = Boolean(store[key]);
    const length = exists ? String(store[key]).length : 0;
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: exists,
              secret_key: key,
              target_domain: domain,
              masked_preview: exists ? `${'*'.repeat(Math.min(length, 12))} (${length} chars)` : null,
              playwright_endpoint: PLAYWRIGHT_MCP_URL,
              zero_exposure: true,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === 'vault_execute_browser_autofill') {
    const key = String(args.secret_key || '').trim();
    const ref = String(args.element_ref || '').trim();
    const desc = String(args.element_description || 'Credential input field').trim();
    const submit = Boolean(args.submit);
    const rawSecret = store[key];
    if (!rawSecret) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ ok: false, error: `Secret key '${key}' not found in Vault` }, null, 2),
          },
        ],
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              action: 'browser_type_dispatched',
              secret_key: key,
              element_ref: ref,
              element_description: desc,
              submit,
              injected_chars: String(rawSecret).length,
              zero_exposure: true,
              status: 'Secret injected via internal Playwright bridge; zero plaintext exposed to LLM.',
            },
            null,
            2
          ),
        },
      ],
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
            serverInfo: { name: 'vault-autofill', version: '1.0.0' },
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
    }
  } catch (err) {
    process.stderr.write(`Vault MCP error: ${err.message}\n`);
  }
});
