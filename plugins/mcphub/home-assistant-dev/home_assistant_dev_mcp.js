#!/usr/bin/env node

/**
 * MCP Server for Home Assistant Dev (Beta)
 * Connects directly over Tailscale to http://localhost
 * Supports HA REST API + Dev Control API (/sync, /logs, /deploy-integration).
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const HA_URL = (process.env.HA_DEV_URL || 'http://localhost').replace(/\/$/, '');
const HA_TOKEN = process.env.HA_DEV_TOKEN || '';
const DEV_CONTROL_TOKEN = process.env.HA_DEV_CONTROL_TOKEN || '';

const server = new Server(
  { name: 'home-assistant-dev', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function haFetch(path, options = {}, useControlToken = false) {
  const token = useControlToken ? DEV_CONTROL_TOKEN : HA_TOKEN;
  const res = await fetch(`${HA_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HA Dev API Error (${res.status}): ${text}`);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'ha_dev_get_states',
      description: 'List all entities and states from Home Assistant Dev (optional domain filter)',
      inputSchema: {
        type: 'object',
        properties: { domain: { type: 'string', description: 'Optional domain filter (e.g. automation, sensor, light)' } },
      },
    },
    {
      name: 'ha_dev_get_state',
      description: 'Get current state and attributes for a single entity in Home Assistant Dev',
      inputSchema: {
        type: 'object',
        properties: { entity_id: { type: 'string' } },
        required: ['entity_id'],
      },
    },
    {
      name: 'ha_dev_call_service',
      description: 'Call a service in Home Assistant Dev',
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string' },
          service: { type: 'string' },
          service_data: { type: 'object' },
        },
        required: ['domain', 'service'],
      },
    },
    {
      name: 'ha_dev_check_config',
      description: 'Run Home Assistant Core configuration check on the Dev instance',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ha_dev_render_template',
      description: 'Render a Jinja2 template in Home Assistant Dev',
      inputSchema: {
        type: 'object',
        properties: { template: { type: 'string' } },
        required: ['template'],
      },
    },
    {
      name: 'ha_dev_get_logs',
      description: 'Fetch tail of Home Assistant Dev error log via Dev Control API',
      inputSchema: {
        type: 'object',
        properties: {
          lines: { type: 'number', default: 150 },
          level: { type: 'string', enum: ['ALL', 'WARNING', 'ERROR', 'CRITICAL'], default: 'ERROR' },
        },
      },
    },
    {
      name: 'ha_dev_trigger_sync',
      description: 'Trigger an on-demand prod->dev sync and restart Home Assistant Dev',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ha_dev_deploy_integration',
      description: 'Deploy an allowlisted FaserF/* custom integration ref into Home Assistant Dev and restart',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'e.g. FaserF/ha-db_infoscreen' },
          ref: { type: 'string', description: 'Git branch, tag, or commit SHA' },
          domain: { type: 'string', description: 'Integration domain folder name' },
        },
        required: ['repo', 'ref', 'domain'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  let result;
  if (name === 'ha_dev_get_states') {
    const states = await haFetch('/api/states');
    result = args.domain
      ? states.filter((s) => s.entity_id.startsWith(`${args.domain}.`))
      : states;
  } else if (name === 'ha_dev_get_state') {
    result = await haFetch(`/api/states/${encodeURIComponent(args.entity_id)}`);
  } else if (name === 'ha_dev_call_service') {
    result = await haFetch(
      `/api/services/${encodeURIComponent(args.domain)}/${encodeURIComponent(args.service)}`,
      { method: 'POST', body: JSON.stringify(args.service_data || {}) }
    );
  } else if (name === 'ha_dev_check_config') {
    result = await haFetch('/api/config/core/check_config', { method: 'POST' });
  } else if (name === 'ha_dev_render_template') {
    result = await haFetch('/api/template', {
      method: 'POST',
      body: JSON.stringify({ template: args.template }),
    });
  } else if (name === 'ha_dev_get_logs') {
    const lines = encodeURIComponent(String(args.lines || 150));
    const level = encodeURIComponent(String(args.level || 'ERROR'));
    result = await haFetch(`/_dev_control/logs?lines=${lines}&level=${level}`, {}, true);
  } else if (name === 'ha_dev_trigger_sync') {
    result = await haFetch('/_dev_control/sync', { method: 'POST' }, true);
  } else if (name === 'ha_dev_deploy_integration') {
    result = await haFetch(
      '/_dev_control/deploy-integration',
      {
        method: 'POST',
        body: JSON.stringify({ repo: args.repo, ref: args.ref, domain: args.domain }),
      },
      true
    );
  } else {
    throw new Error(`Unknown tool: ${name}`);
  }
  return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }] };
});

const transport = new StdioServerTransport();
await server.connect(transport);
