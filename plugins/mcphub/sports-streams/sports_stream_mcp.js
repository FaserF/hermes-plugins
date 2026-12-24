#!/usr/bin/env node

/**
 * Live Sports & IPTV Streaming MCP Server for Hermes Agent & MCPHub
 * Connects to Vavoo IPTV Proxy and EasyProxy for live sports search, stream resolution, and diagnostics.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const VAVOO_URL = process.env.VAVOO_URL || 'http://vavoo-proxy:8888';
const EASYPROXY_URL = process.env.EASYPROXY_URL || 'http://easyproxy-sports:7860';

const server = new Server(
  { name: 'sports-stream-proxy', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'search_sports_channels',
        description: 'Search available live sports TV channels from Vavoo Proxy (Sky Sport, Sky Bundesliga, DAZN, Eurosport, Telekom Sport, Amazon Prime Sport).',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Search keyword (e.g. "Bayern", "Bundesliga", "DAZN 1", "Sky Sport 1", "Eurosport"). Case-insensitive.'
            },
            country: {
              type: 'string',
              description: 'Country filter (defaults to "Germany").'
            }
          },
          required: ['query']
        }
      },
      {
        name: 'resolve_vavoo_stream',
        description: 'Resolve a live stream playback URL for a specific Vavoo stream ID or channel, verifying dynamic token generation.',
        inputSchema: {
          type: 'object',
          properties: {
            stream_id: {
              type: 'string',
              description: 'Vavoo channel ID or stream hash (e.g. "0d4454159d249c27c933a7").'
            }
          },
          required: ['stream_id']
        }
      },
      {
        name: 'extract_easyproxy_stream',
        description: 'Extract and proxy a live sports stream from an external sports site URL via EasyProxy (sportsonline, dlstreams, sports99, etc.).',
        inputSchema: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'Target live streaming page URL (e.g. from sportzonline or dlive).'
            },
            host: {
              type: 'string',
              description: 'Extractor host name (e.g. "sportsonline", "dlstreams", "sports99", "freeshot").'
            }
          },
          required: ['url']
        }
      },
      {
        name: 'get_streaming_proxies_health',
        description: 'Check health, uptime, and connectivity for both Vavoo IPTV Proxy and EasyProxy.',
        inputSchema: {
          type: 'object',
          properties: {}
        }
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    if (name === 'get_streaming_proxies_health') {
      const results = { vavoo_proxy: {}, easyproxy: {} };

      try {
        const t0 = Date.now();
        const vRes = await fetch(`${VAVOO_URL}/`);
        results.vavoo_proxy = {
          status: vRes.ok ? 'healthy' : 'unhealthy',
          status_code: vRes.status,
          latency_ms: Date.now() - t0,
          url: VAVOO_URL
        };
      } catch (err) {
        results.vavoo_proxy = { status: 'down', error: err.message };
      }

      try {
        const t0 = Date.now();
        const eRes = await fetch(`${EASYPROXY_URL}/health`);
        const eJson = await eRes.json();
        results.easyproxy = {
          status: eRes.ok ? 'healthy' : 'unhealthy',
          status_code: eRes.status,
          latency_ms: Date.now() - t0,
          version: eJson.version,
          url: EASYPROXY_URL
        };
      } catch (err) {
        results.easyproxy = { status: 'down', error: err.message };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(results, null, 2) }]
      };
    }

    if (name === 'search_sports_channels') {
      const country = args.country || 'Germany';
      const query = (args.query || '').toLowerCase();

      const res = await fetch(`${VAVOO_URL}/channels.m3u8?country=${encodeURIComponent(country)}`);
      if (!res.ok) {
        throw new Error(`Failed to fetch playlist: ${res.status} ${res.statusText}`);
      }

      const text = await res.text();
      const lines = text.split('\n');
      const matches = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('#EXTINF')) {
          if (line.toLowerCase().includes(query)) {
            const nameMatch = line.match(/tvg-name="([^"]+)"/);
            const channelName = nameMatch ? nameMatch[1] : line;
            let streamUrl = '';
            for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
              if (lines[j].startsWith('http')) {
                streamUrl = lines[j];
                break;
              }
            }
            matches.push({ name: channelName, stream_url: streamUrl });
          }
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                query,
                country,
                total_matches: matches.length,
                channels: matches.slice(0, 50)
              },
              null,
              2
            )
          }
        ]
      };
    }

    if (name === 'resolve_vavoo_stream') {
      const streamId = args.stream_id.trim();
      const url = `${VAVOO_URL}/stream/${encodeURIComponent(streamId)}`;

      const res = await fetch(url, { headers: { 'User-Agent': 'VAVOO/2.6' } });
      const text = await res.text();

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                stream_id: streamId,
                status_code: res.status,
                content_type: res.headers.get('content-type'),
                preview: text.split('\n').slice(0, 10).join('\n')
              },
              null,
              2
            )
          }
        ]
      };
    }

    if (name === 'extract_easyproxy_stream') {
      const targetUrl = args.url;
      const host = args.host || 'sportsonline';
      const extractUrl = `${EASYPROXY_URL}/extractor/video.m3u8?host=${encodeURIComponent(host)}&d=${encodeURIComponent(targetUrl)}`;

      const res = await fetch(extractUrl);
      const text = await res.text();

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                source_url: targetUrl,
                extractor_host: host,
                status_code: res.status,
                extracted_playlist: text.slice(0, 1000)
              },
              null,
              2
            )
          }
        ]
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${error.message}` }],
      isError: true
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);

