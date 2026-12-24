#!/usr/bin/env node
/**
 * SearXNG Federated Metasearch & Real-Time AI Discourse Pulse MCP Server
 * Connects Hermes directly to the self-hosted SearXNG instance on the Oracle VM.
 * Supports private JSON searches across Google, Bing, Reddit, GitHub, Wikipedia, Scholar,
 * plus Grok-style real-time community discourse & trend aggregation (Reddit, HackerNews, Social/X) for AI grounding.
 */

import http from 'http';
import https from 'https';
import readline from 'readline';

const SEARXNG_HOST = process.env.SEARXNG_HOST || 'searxng';
const SEARXNG_PORT = parseInt(process.env.SEARXNG_PORT || '8080', 10);

async function searchSearxng(query, options = {}) {
  const params = new URLSearchParams({
    q: query,
    format: 'json',
    language: options.language || 'de-DE',
  });

  if (options.categories) {
    params.set('categories', options.categories);
  }
  if (options.engines) {
    params.set('engines', options.engines);
  }
  if (options.time_range) {
    params.set('time_range', options.time_range);
  }

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: SEARXNG_HOST,
        port: SEARXNG_PORT,
        path: `/search?${params.toString()}`,
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Jarvis-Hermes/5.0 (Autonomous Agent Fleet)',
        },
        timeout: 10000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              const parsed = JSON.parse(data);
              const cleanResults = (parsed.results || []).slice(0, options.limit || 8).map((r) => ({
                title: r.title,
                url: r.url,
                content: r.content,
                engine: r.engine,
                publishedDate: r.publishedDate,
              }));
              resolve({
                query,
                count: cleanResults.length,
                results: cleanResults,
                infoboxes: parsed.infoboxes || [],
              });
            } else {
              resolve({ error: `SearXNG error HTTP ${res.statusCode}: ${data}` });
            }
          } catch (e) {
            resolve({ error: `Failed to parse SearXNG JSON: ${e.message}`, raw: data });
          }
        });
      }
    );
    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('SearXNG request timed out'));
    });
    req.end();
  });
}

function fetchHnStories(query, limit = 5) {
  const encoded = encodeURIComponent(query);
  return new Promise((resolve) => {
    const req = https.get(
      `https://hn.algolia.com/api/v1/search_by_date?query=${encoded}&tags=story&hitsPerPage=${limit}`,
      { timeout: 6000 },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            const hits = (parsed.hits || []).map((h) => ({
              title: h.title,
              url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
              points: h.points || 0,
              comments: h.num_comments || 0,
              created_at: h.created_at,
              source: 'hackernews',
            }));
            resolve(hits);
          } catch {
            resolve([]);
          }
        });
      }
    );
    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      req.destroy();
      resolve([]);
    });
  });
}

const TOOLS = [
  {
    name: 'searxng_search',
    description: 'Perform a private, unmetered federated web search via self-hosted SearXNG across Google, Bing, DuckDuckGo, Reddit, Wikipedia, GitHub, and academic sources.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query or keywords' },
        categories: { type: 'string', enum: ['general', 'it', 'science', 'news', 'files', 'social media'], default: 'general', description: 'Category to focus search on' },
        time_range: { type: 'string', enum: ['day', 'week', 'month', 'year'], description: 'Optional time filter' },
        limit: { type: 'number', default: 8, description: 'Number of results to return (max 20)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'discourse_pulse_search',
    description: 'Grok-style real-time public discourse, developer sentiment & breaking trend grounding for AI. Aggregates live community posts from SearXNG (Reddit/Social/X/Tech) and HackerNews.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Topic, technology, event, or product to analyze' },
        time_range: { type: 'string', enum: ['day', 'week', 'month'], default: 'week', description: 'Recency window' },
        limit: { type: 'number', default: 8, description: 'Max combined items per source' },
      },
      required: ['topic'],
    },
  },
];

async function handleToolCall(name, args) {
  if (name === 'searxng_search') {
    try {
      const res = await searchSearxng(args.query, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      };
    } catch (e) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: e.message }, null, 2) }],
      };
    }
  }

  if (name === 'discourse_pulse_search') {
    const topic = String(args.topic || '').trim();
    const limit = Math.min(Number(args.limit || 8), 15);
    const timeRange = args.time_range || 'week';
    const [searxSocial, hnHits] = await Promise.all([
      searchSearxng(`${topic} (site:reddit.com OR site:x.com OR site:news.ycombinator.com OR site:github.com)`, {
        time_range: timeRange,
        limit,
        language: 'en-US',
      }).catch(() => ({ results: [] })),
      fetchHnStories(topic, Math.min(limit, 6)),
    ]);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              topic,
              time_range: timeRange,
              community_discourse: searxSocial.results || [],
              hackernews_pulse: hnHits,
              total_signals: (searxSocial.results || []).length + hnHits.length,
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
            serverInfo: { name: 'searxng', version: '1.1.0' },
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
    process.stderr.write(`SearXNG MCP error: ${err.message}\n`);
  }
});
