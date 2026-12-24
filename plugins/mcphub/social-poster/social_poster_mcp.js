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

const INSTAGRAM_ACCESS_TOKEN = process.env.INSTAGRAM_ACCESS_TOKEN || '';
const INSTAGRAM_ACCOUNT_ID = process.env.INSTAGRAM_ACCOUNT_ID || '';
const TIKTOK_ACCESS_TOKEN = process.env.TIKTOK_ACCESS_TOKEN || '';

const server = new Server(
  { name: 'social-poster', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'instagram_publish_reel',
        description: 'Publish a video reel to an Instagram Professional/Creator account via Meta Graph API',
        inputSchema: {
          type: 'object',
          properties: {
            video_url: { type: 'string', description: 'Publicly reachable HTTPS URL of the MP4 video' },
            caption: { type: 'string', description: 'Caption including hashtags and links' },
            share_to_feed: { type: 'boolean', description: 'Whether to show also in main profile grid', default: true }
          },
          required: ['video_url', 'caption']
        }
      },
      {
        name: 'tiktok_publish_video',
        description: 'Publish a video to TikTok using the TikTok Content Posting API v2',
        inputSchema: {
          type: 'object',
          properties: {
            video_url: { type: 'string', description: 'Public HTTPS URL of the video or video binary source' },
            title: { type: 'string', description: 'Video title / description (max 150 chars)' },
            privacy_level: { type: 'string', description: 'PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, SELF_ONLY', default: 'PUBLIC_TO_EVERYONE' }
          },
          required: ['video_url', 'title']
        }
      },
      {
        name: 'social_check_status',
        description: 'Check credential configuration status for Instagram and TikTok',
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

  if (name === 'social_check_status') {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          instagram: {
            configured: Boolean(INSTAGRAM_ACCESS_TOKEN && INSTAGRAM_ACCOUNT_ID),
            account_id: INSTAGRAM_ACCOUNT_ID ? `${INSTAGRAM_ACCOUNT_ID.slice(0, 4)}...` : null
          },
          tiktok: {
            configured: Boolean(TIKTOK_ACCESS_TOKEN),
            token_present: Boolean(TIKTOK_ACCESS_TOKEN)
          }
        }, null, 2)
      }]
    };
  }

  if (name === 'instagram_publish_reel') {
    if (!INSTAGRAM_ACCESS_TOKEN || !INSTAGRAM_ACCOUNT_ID) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Instagram credentials not configured. Please set INSTAGRAM_ACCESS_TOKEN and INSTAGRAM_ACCOUNT_ID in .env.secrets' }]
      };
    }

    try {
      // Step 1: Create media container
      const containerUrl = `https://graph.facebook.com/v20.0/${INSTAGRAM_ACCOUNT_ID}/media`;
      const containerParams = new URLSearchParams({
        media_type: 'REELS',
        video_url: args.video_url,
        caption: args.caption,
        share_to_feed: String(args.share_to_feed ?? true),
        access_token: INSTAGRAM_ACCESS_TOKEN
      });
      const cRes = await fetch(`${containerUrl}?${containerParams.toString()}`, { method: 'POST' });
      const cData = await cRes.json();
      if (!cData.id) throw new Error(`Container creation failed: ${JSON.stringify(cData)}`);

      // Step 2: Publish container
      const publishUrl = `https://graph.facebook.com/v20.0/${INSTAGRAM_ACCOUNT_ID}/media_publish`;
      const pubParams = new URLSearchParams({
        creation_id: cData.id,
        access_token: INSTAGRAM_ACCESS_TOKEN
      });
      const pRes = await fetch(`${publishUrl}?${pubParams.toString()}`, { method: 'POST' });
      const pData = await pRes.json();
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, post_id: pData.id }, null, 2) }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: `Instagram Reel Error: ${err.message}` }] };
    }
  }

  if (name === 'tiktok_publish_video') {
    if (!TIKTOK_ACCESS_TOKEN) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'TikTok Access Token not configured. Please set TIKTOK_ACCESS_TOKEN in .env.secrets' }]
      };
    }

    try {
      const initUrl = 'https://open.tiktokapis.com/v2/post/publish/video/init/';
      const payload = {
        post_info: {
          title: args.title,
          privacy_level: args.privacy_level || 'PUBLIC_TO_EVERYONE',
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false
        },
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: args.video_url
        }
      };
      const res = await fetch(initUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${TIKTOK_ACCESS_TOKEN}`,
          'Content-Type': 'application/json; charset=UTF-8'
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: `TikTok Video Error: ${err.message}` }] };
    }
  }

  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
