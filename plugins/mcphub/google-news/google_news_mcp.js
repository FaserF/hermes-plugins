import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const GOOGLE_NEWS_BASE = 'https://news.google.com/rss';

const TOPIC_MAP = {
  top: '',
  technology: '/headlines/section/topic/TECHNOLOGY?hl=de&gl=DE&ceid=DE:de',
  business: '/headlines/section/topic/BUSINESS?hl=de&gl=DE&ceid=DE:de',
  science: '/headlines/section/topic/SCIENCE?hl=de&gl=DE&ceid=DE:de',
  health: '/headlines/section/topic/HEALTH?hl=de&gl=DE&ceid=DE:de',
  germany: '/headlines/section/topic/NATION?hl=de&gl=DE&ceid=DE:de',
  world: '/headlines/section/topic/WORLD?hl=de&gl=DE&ceid=DE:de',
};

const server = new Server(
  { name: 'google-news', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

function parseRssXml(xmlText, limit = 10, sourceFilter = '') {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xmlText)) !== null && items.length < limit) {
    const itemBlock = match[1];
    const titleMatch = itemBlock.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = itemBlock.match(/<link>([\s\S]*?)<\/link>/i);
    const pubDateMatch = itemBlock.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const sourceMatch = itemBlock.match(/<source[^>]*>([\s\S]*?)<\/source>/i);

    let rawTitle = titleMatch ? titleMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/gi, '$1').trim() : 'Ohne Titel';
    const link = linkMatch ? linkMatch[1].trim() : '';
    const pubDate = pubDateMatch ? pubDateMatch[1].trim() : '';
    const source = sourceMatch ? sourceMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/gi, '$1').trim() : '';

    if (sourceFilter && source && !source.toLowerCase().includes(sourceFilter.toLowerCase())) {
      continue;
    }

    if (source && rawTitle.endsWith(` - ${source}`)) {
      rawTitle = rawTitle.slice(0, -(source.length + 3)).trim();
    }

    items.push({
      title: rawTitle,
      source: source || 'Google News',
      published: pubDate,
      link,
    });
  }
  return items;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'google_news_top_stories',
      description: 'Get latest top news headlines from Google News Germany (curated and factual).',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 10, description: 'Number of stories to return (default: 10, max: 25)' },
          source_filter: { type: 'string', description: 'Optional: Filter by preferred publisher/source (e.g. "Spiegel", "Heise", "Golem", "Tagesschau")' },
        },
      },
    },
    {
      name: 'google_news_topic',
      description: 'Get Google News by topic: technology, business, science, health, germany, world.',
      inputSchema: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            enum: ['technology', 'business', 'science', 'health', 'germany', 'world'],
            description: 'Topic category',
          },
          limit: { type: 'number', default: 10, description: 'Max news items (default: 10)' },
          source_filter: { type: 'string', description: 'Optional publisher filter' },
        },
        required: ['topic'],
      },
    },
    {
      name: 'google_news_search',
      description: 'Search Google News for specific queries, companies, or events (e.g. "Home Assistant", "OpenAI", "DAX", "Finanzfluss").',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search term' },
          limit: { type: 'number', default: 10, description: 'Max news items (default: 10)' },
          source_filter: { type: 'string', description: 'Optional publisher filter' },
        },
        required: ['query'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    let url = `${GOOGLE_NEWS_BASE}?hl=de&gl=DE&ceid=DE:de`;
    const limit = Math.min(Number(args.limit || 10), 25);
    const sourceFilter = String(args.source_filter || '').trim();

    if (name === 'google_news_topic') {
      const topic = String(args.topic || '').toLowerCase();
      const path = TOPIC_MAP[topic] || TOPIC_MAP.technology;
      url = `${GOOGLE_NEWS_BASE}${path}`;
    } else if (name === 'google_news_search') {
      const q = encodeURIComponent(String(args.query || ''));
      url = `${GOOGLE_NEWS_BASE}/search?q=${q}&hl=de&gl=DE&ceid=DE:de`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      throw new Error(`Google News returned HTTP ${res.status}`);
    }

    const xmlText = await res.text();
    const stories = parseRssXml(xmlText, limit, sourceFilter);
    return {
      content: [{ type: 'text', text: JSON.stringify(stories, null, 2) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Google News MCP Error: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
