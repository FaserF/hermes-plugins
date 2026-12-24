import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  getChannelFeed,
  getVideoDetails,
  getVideoTranscript,
  searchVideosApiOrFallback,
} from './youtube_api.js';

const server = new Server(
  { name: 'youtube', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'youtube_search_videos',
      description:
        'Search YouTube videos or channels via YouTube Data API v3 (OAuth/Key) with automatic zero-config Innertube fallback.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query string' },
          max_results: { type: 'number', default: 10, description: 'Max results to return (default: 10)' },
          type: { type: 'string', enum: ['video', 'channel'], default: 'video', description: 'Result type' },
        },
        required: ['query'],
      },
    },
    {
      name: 'youtube_get_video_details',
      description:
        'Fetch comprehensive metadata for a YouTube video (title, description, channel, view/like counts, duration, chapters, tags).',
      inputSchema: {
        type: 'object',
        properties: {
          video: { type: 'string', description: 'YouTube Video ID or full watch/shorts URL' },
        },
        required: ['video'],
      },
    },
    {
      name: 'youtube_get_transcript',
      description:
        'Fetch full video captions/transcripts (with DE/EN auto-fallback via Innertube timedtext API) for RAG and video summarization.',
      inputSchema: {
        type: 'object',
        properties: {
          video: { type: 'string', description: 'YouTube Video ID or full URL' },
          language: { type: 'string', default: 'de', description: 'Preferred caption language code (default: de, falls back to en)' },
        },
        required: ['video'],
      },
    },
    {
      name: 'youtube_get_channel_feed',
      description:
        'Fetch latest uploads of any YouTube channel via its RSS/Atom feed (accepts channel_id UC..., @handle, or channel URL).',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'YouTube channel ID (UC...), @handle, or channel URL' },
          limit: { type: 'number', default: 10, description: 'Number of latest uploads to return (max 15)' },
        },
        required: ['channel'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    let result;
    switch (name) {
      case 'youtube_search_videos':
        result = await searchVideosApiOrFallback(
          String(args.query || ''),
          Number(args.max_results || 10),
          String(args.type || 'video')
        );
        break;
      case 'youtube_get_video_details':
        result = await getVideoDetails(args.video);
        break;
      case 'youtube_get_transcript':
        result = await getVideoTranscript(args.video, String(args.language || 'de'));
        break;
      case 'youtube_get_channel_feed':
        result = await getChannelFeed(args.channel, Number(args.limit || 10));
        break;
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `YouTube MCP Error (${name}): ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
