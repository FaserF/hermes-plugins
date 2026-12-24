import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || '';
const FIRECRAWL_API_URL = process.env.FIRECRAWL_API_URL || 'https://api.firecrawl.dev';

const server = new Server(
  { name: 'firecrawl-alexandria', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function callFirecrawl(endpoint, payload, method = 'POST', timeoutMs = 30000) {
  if (!FIRECRAWL_API_KEY) {
    throw new Error('FIRECRAWL_API_KEY is not configured.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const options = {
      method,
      headers: {
        'Authorization': `Bearer ${FIRECRAWL_API_KEY}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    };
    if (method === 'POST' && payload) {
      options.body = JSON.stringify(payload);
    }

    const res = await fetch(`${FIRECRAWL_API_URL}${endpoint}`, options);
    clearTimeout(timeoutId);

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Firecrawl request failed with status ${res.status}`);
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'firecrawl_scrape',
        description: 'Scrape a URL and convert page content into clean Markdown, HTML, or structured data.',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'The URL to scrape' },
            formats: {
              type: 'array',
              items: { type: 'string' },
              description: 'Output formats (e.g. markdown, html)',
            },
          },
          required: ['url'],
        },
      },
      {
        name: 'firecrawl_search',
        description: 'Search the web via Firecrawl and extract contents from top ranking results.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query' },
            limit: { type: 'number', description: 'Number of search results to retrieve (default 5)' },
          },
          required: ['query'],
        },
      },
      {
        name: 'firecrawl_people_search',
        description: 'Search 270M+ company and people records in Alexandria (find prospects, work emails, job history, and professional backgrounds).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Name, title, company, or query description to search people/companies' },
            company: { type: 'string', description: 'Filter by company name or domain' },
            title: { type: 'string', description: 'Filter by job title/role' },
            limit: { type: 'number', description: 'Maximum number of records to return (default 5)' },
          },
          required: ['query'],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === 'firecrawl_scrape') {
      const data = await callFirecrawl('/v1/scrape', {
        url: args.url,
        formats: args.formats || ['markdown'],
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    }

    if (name === 'firecrawl_search') {
      const data = await callFirecrawl('/v1/search', {
        query: args.query,
        limit: args.limit || 5,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    }

    if (name === 'firecrawl_people_search') {
      const searchPayload = {
        query: args.company ? `${args.query} "${args.company}"` : args.query,
        limit: args.limit || 5,
        scrapeOptions: { formats: ['markdown'] }
      };
      const data = await callFirecrawl('/v1/search', searchPayload);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error executing ${name}: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
