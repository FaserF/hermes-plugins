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

const PIXABAY_API_KEY = process.env.PIXABAY_API_KEY || '40487106-3652d15e5bb9c11b3f88457e0';
const FREESOUND_API_KEY = process.env.FREESOUND_API_KEY || 'g5PyRayUzvyCYXz12ATuV7xjfEjEPDMC7lhmNzOS';

const server = new Server(
  { name: 'viral-assets', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'pixabay_search_videos',
        description: 'Search royalty-free B-roll stock videos on Pixabay for Shorts/Reels (finance, technology, abstract, nature, etc.)',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search keywords, e.g. "finance money" or "cyberpunk neon"' },
            per_page: { type: 'number', description: 'Number of video results (default: 5, max: 20)' },
            video_type: { type: 'string', description: '"all", "film", or "animation"', enum: ['all', 'film', 'animation'] }
          },
          required: ['query']
        }
      },
      {
        name: 'freesound_search_audio',
        description: 'Search ambient sounds, background music and SFX on Freesound.org API',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search keywords, e.g. "lofi", "ambient hum", "drone", "rain"' },
            page_size: { type: 'number', description: 'Number of results (default: 5)' }
          },
          required: ['query']
        }
      },
      {
        name: 'google_trends_rss',
        description: 'Fetch real-time top search trends from Google Trends RSS feed without API key',
        inputSchema: {
          type: 'object',
          properties: {
            geo: { type: 'string', description: 'Country code, e.g. "DE", "US", "GB"', default: 'DE' }
          }
        }
      },
      {
        name: 'coingecko_trending_coins',
        description: 'Fetch organically trending crypto coins and search volume via CoinGecko open API',
        inputSchema: {
          type: 'object',
          properties: {}
        }
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'pixabay_search_videos') {
    const q = encodeURIComponent(args.query || 'finance');
    const perPage = args.per_page || 5;
    const vType = args.video_type || 'all';
    const url = `https://pixabay.com/api/videos/?key=${PIXABAY_API_KEY}&q=${q}&per_page=${perPage}&video_type=${vType}`;
    
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`Pixabay API error HTTP ${res.status}`);
      const data = await res.json();
      const hits = (data.hits || []).map((h) => ({
        id: h.id,
        tags: h.tags,
        duration: h.duration,
        views: h.views,
        downloads: h.downloads,
        video_url: h.videos?.medium?.url || h.videos?.small?.url || h.videos?.large?.url,
        width: h.videos?.medium?.width || h.videos?.small?.width,
        height: h.videos?.medium?.height || h.videos?.small?.height
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ total: data.totalHits, results: hits }, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Error fetching Pixabay videos: ${err.message}` }], isError: true };
    }
  }

  if (name === 'freesound_search_audio') {
    const q = encodeURIComponent(args.query || 'ambient');
    const pageSize = args.page_size || 5;
    const url = `https://freesound.org/apiv2/search/text/?query=${q}&token=${FREESOUND_API_KEY}&page_size=${pageSize}&format=json&fields=id,name,previews,duration,license`;
    
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`Freesound API error HTTP ${res.status}`);
      const data = await res.json();
      const hits = (data.results || []).map((s) => ({
        id: s.id,
        name: s.name,
        duration: s.duration,
        license: s.license,
        preview_url: s.previews?.['preview-hq-mp3'] || s.previews?.['preview-lq-mp3']
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ count: data.count, results: hits }, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Error fetching Freesound audio: ${err.message}` }], isError: true };
    }
  }

  if (name === 'google_trends_rss') {
    const geo = args.geo || 'DE';
    const url = `https://trends.google.com/trending/rss?geo=${geo}`;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const xml = await res.text();
      const items = [];
      const itemRegex = /<item>[\s\S]*?<title>(.*?)<\/title>[\s\S]*?<\/item>/g;
      let match;
      while ((match = itemRegex.exec(xml)) !== null && items.length < 15) {
        items.push(match[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim());
      }
      return { content: [{ type: 'text', text: JSON.stringify({ geo, count: items.length, trends: items }, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Error fetching Google Trends: ${err.message}` }], isError: true };
    }
  }

  if (name === 'coingecko_trending_coins') {
    const url = 'https://api.coingecko.com/api/v3/search/trending';
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const data = await res.json();
      const coins = (data.coins || []).map((c) => ({
        id: c.item?.id,
        name: c.item?.name,
        symbol: c.item?.symbol,
        market_cap_rank: c.item?.market_cap_rank,
        thumb: c.item?.thumb
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ count: coins.length, trending_coins: coins }, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Error fetching CoinGecko trending: ${err.message}` }], isError: true };
    }
  }

  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
