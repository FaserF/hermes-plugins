#!/usr/bin/env node

/**
 * MCP Server for Home Assistant (Father / Sewefri)
 * Connects directly over Tailscale to https://127.0.0.1:8123 / http://localhost
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// Ignore self-signed / Cloudflare Origin certs on internal Tailscale link
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const HA_URL = process.env.HA_FATHER_URL || 'https://127.0.0.1:8123';
const HA_TOKEN = process.env.HA_FATHER_TOKEN || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiI2ZmY2YWMxODFmNmI0MzUzYmFiYzk1OWNkNjg5NmEzNiIsImlhdCI6MTc5MzYyMDU0MywiZXhwIjoyMTA4OTgwNTQzfQ.hR8DQvZKw4vOyYnfMgVO2EGn0bDBp1ugueTjJWs2lxM';

const server = new Server(
  {
    name: 'home-assistant-father',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

async function haFetch(path, options = {}) {
  const url = `${HA_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${HA_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HA API Error (${res.status}): ${text}`);
  }
  return res.json();
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'ha_father_get_states',
        description: "List all entities and their states from father's Home Assistant",
        inputSchema: {
          type: 'object',
          properties: {
            domain: {
              type: 'string',
              description: 'Optional domain filter (e.g. sensor, light, switch, climate)',
            },
          },
        },
      },
      {
        name: 'ha_father_get_state',
        description: "Get current state and attributes for a specific entity in father's Home Assistant",
        inputSchema: {
          type: 'object',
          properties: {
            entity_id: {
              type: 'string',
              description: 'Entity ID (e.g. light.wohnzimmer, sensor.temperature)',
            },
          },
          required: ['entity_id'],
        },
      },
      {
        name: 'ha_father_call_service',
        description: "Call a service (e.g. switch.turn_on, light.turn_off, homeassistant.restart) in father's Home Assistant",
        inputSchema: {
          type: 'object',
          properties: {
            domain: {
              type: 'string',
              description: 'Service domain (e.g. light, switch, homeassistant)',
            },
            service: {
              type: 'string',
              description: 'Service name (e.g. turn_on, turn_off, restart)',
            },
            service_data: {
              type: 'object',
              description: 'Service payload parameters (e.g. {"entity_id": "light.flur"})',
            },
          },
          required: ['domain', 'service'],
        },
      },
      {
        name: 'ha_father_get_history',
        description: "Get state history for an entity in father's Home Assistant",
        inputSchema: {
          type: 'object',
          properties: {
            entity_id: {
              type: 'string',
              description: 'Entity ID to inspect history for',
            },
            hours: {
              type: 'number',
              description: 'Hours of history to fetch (default: 24)',
            },
          },
          required: ['entity_id'],
        },
      },
      {
        name: 'ha_father_render_template',
        description: "Render a Home Assistant Jinja2 template in father's Home Assistant",
        inputSchema: {
          type: 'object',
          properties: {
            template: {
              type: 'string',
              description: 'Jinja2 template string to render',
            },
          },
          required: ['template'],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === 'ha_father_get_states') {
      const states = await haFetch('/api/states');
      const filtered = args?.domain
        ? states.filter((s) => s.entity_id.startsWith(`${args.domain}.`))
        : states;
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(filtered, null, 2),
          },
        ],
      };
    }

    if (name === 'ha_father_get_state') {
      const state = await haFetch(`/api/states/${encodeURIComponent(args.entity_id)}`);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(state, null, 2),
          },
        ],
      };
    }

    if (name === 'ha_father_call_service') {
      const result = await haFetch(`/api/services/${args.domain}/${args.service}`, {
        method: 'POST',
        body: JSON.stringify(args.service_data || {}),
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    if (name === 'ha_father_get_history') {
      const hours = args?.hours || 24;
      const start = new Date(Date.now() - hours * 3600 * 1000).toISOString();
      const history = await haFetch(
        `/api/history/period/${start}?filter_entity_id=${encodeURIComponent(args.entity_id)}`
      );
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(history, null, 2),
          },
        ],
      };
    }

    if (name === 'ha_father_render_template') {
      const rendered = await haFetch('/api/template', {
        method: 'POST',
        body: JSON.stringify({ template: args.template }),
      });
      return {
        content: [
          {
            type: 'text',
            text: typeof rendered === 'string' ? rendered : JSON.stringify(rendered, null, 2),
          },
        ],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    return {
      content: [
        {
          type: 'text',
          text: `Error executing ${name}: ${err.message}`,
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

run().catch((err) => {
  console.error('Fatal error in home-assistant-father MCP server:', err);
  process.exit(1);
});
