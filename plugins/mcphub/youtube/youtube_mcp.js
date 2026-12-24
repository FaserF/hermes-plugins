import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs/promises';
import path from 'node:path';

const GOOGLE_MCP_DIR = process.env.GOOGLE_MCP_DIR || '/app/data/.google-services-mcp';
const GOOGLE_MCP_CLIENT_ID = process.env.GOOGLE_MCP_CLIENT_ID || '';
const GOOGLE_MCP_CLIENT_SECRET = process.env.GOOGLE_MCP_CLIENT_SECRET || '';
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const server = new Server(
  { name: 'youtube', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function getGoogleAccessToken() {
  try {
    const configRaw = await fs.readFile(path.join(GOOGLE_MCP_DIR, 'config.json'), 'utf8').catch(() => '{}');
    const config = JSON.parse(configRaw);
    const clientId = GOOGLE_MCP_CLIENT_ID || config.clientId || '';
    const clientSecret = GOOGLE_MCP_CLIENT_SECRET || config.clientSecret || '';
    const accountName = config.defaultAccount || 'default';
    const accountPath = path.join(GOOGLE_MCP_DIR, 'accounts', `${accountName}.json`);
    const accountRaw = await fs.readFile(accountPath, 'utf8');
    const account = JSON.parse(accountRaw);

    if (account.accessToken && account.expiryDate && Date.now() < account.expiryDate - 60000) {
      return account.accessToken;
    }

    if (account.refreshToken && clientId && clientSecret) {
      const params = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: account.refreshToken,
        grant_type: 'refresh_token',
      });
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.access_token) {
          account.accessToken = data.access_token;
          account.expiryDate = Date.now() + (data.expires_in || 3600) * 1000;
          await fs.writeFile(accountPath, JSON.stringify(account, null, 2), 'utf8').catch(() => {});
          return account.accessToken;
        }
      }
    }
    return account.accessToken || null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function extractVideoId(input) {
  const raw = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.slice(1).split('/')[0];
    }
    if (u.searchParams.has('v')) {
      return u.searchParams.get('v');
    }
    const shortsMatch = u.pathname.match(/\/(?:shorts|embed|v)\/([a-zA-Z0-9_-]{11})/);
    if (shortsMatch) return shortsMatch[1];
  } catch {
    const m = raw.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }
  return raw;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)));
}

function parseChaptersFromDescription(description) {
  const chapters = [];
  const lines = String(description || '').split('\n');
  const timeRegex = /(?:^|\s)((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\s+|-+|\s*[-–—]\s*)(.+)$/;
  for (const line of lines) {
    const m = line.trim().match(timeRegex);
    if (m) {
      chapters.push({ timestamp: m[1].trim(), title: m[2].trim() });
    }
  }
  return chapters;
}

async function searchVideosApiOrFallback(query, maxResults = 10, type = 'video') {
  const token = await getGoogleAccessToken();
  if (token || YOUTUBE_API_KEY) {
    try {
      const u = new URL('https://www.googleapis.com/youtube/v3/search');
      u.searchParams.set('part', 'snippet');
      u.searchParams.set('q', query);
      u.searchParams.set('maxResults', String(Math.min(maxResults, 25)));
      u.searchParams.set('type', type);
      if (YOUTUBE_API_KEY && !token) u.searchParams.set('key', YOUTUBE_API_KEY);
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetchWithTimeout(u.toString(), { headers });
      if (res.ok) {
        const data = await res.json();
        const items = (data.items || []).map((item) => {
          const vid = item.id?.videoId || item.id?.channelId || item.id?.playlistId || '';
          const isChannel = item.id?.kind === 'youtube#channel';
          return {
            id: vid,
            type: isChannel ? 'channel' : 'video',
            title: decodeHtmlEntities(item.snippet?.title || ''),
            channel: decodeHtmlEntities(item.snippet?.channelTitle || ''),
            channelId: item.snippet?.channelId || '',
            publishedAt: item.snippet?.publishedAt || '',
            description: decodeHtmlEntities(item.snippet?.description || ''),
            url: isChannel
              ? `https://www.youtube.com/channel/${vid}`
              : `https://www.youtube.com/watch?v=${vid}`,
          };
        });
        return { source: 'youtube_data_api_v3', query, count: items.length, results: items };
      }
    } catch {
      // Fallback to Innertube below
    }
  }

  // Fallback: YouTube Innertube Search API (no key required)
  const res = await fetchWithTimeout('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: {
        client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'de', gl: 'DE' },
      },
      query,
    }),
  });
  const data = await res.json();
  const results = [];
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      if (item.videoRenderer) {
        const v = item.videoRenderer;
        const vid = v.videoId;
        results.push({
          id: vid,
          type: 'video',
          title: v.title?.runs?.map((r) => r.text).join('') || '',
          channel: v.ownerText?.runs?.[0]?.text || '',
          channelId: v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || '',
          duration: v.lengthText?.simpleText || '',
          views: v.viewCountText?.simpleText || '',
          publishedAt: v.publishedTimeText?.simpleText || '',
          description:
            v.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map((r) => r.text).join('') || '',
          url: `https://www.youtube.com/watch?v=${vid}`,
        });
      } else if (item.channelRenderer) {
        const c = item.channelRenderer;
        results.push({
          id: c.channelId,
          type: 'channel',
          title: c.title?.simpleText || '',
          subscribers: c.subscriberCountText?.simpleText || '',
          description: c.descriptionSnippet?.runs?.map((r) => r.text).join('') || '',
          url: `https://www.youtube.com/channel/${c.channelId}`,
        });
      }
      if (results.length >= maxResults) break;
    }
    if (results.length >= maxResults) break;
  }
  return { source: 'innertube_web', query, count: results.length, results };
}

async function getVideoDetails(videoInput) {
  const videoId = extractVideoId(videoInput);
  const token = await getGoogleAccessToken();
  if (token || YOUTUBE_API_KEY) {
    try {
      const u = new URL('https://www.googleapis.com/youtube/v3/videos');
      u.searchParams.set('part', 'snippet,contentDetails,statistics');
      u.searchParams.set('id', videoId);
      if (YOUTUBE_API_KEY && !token) u.searchParams.set('key', YOUTUBE_API_KEY);
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetchWithTimeout(u.toString(), { headers });
      if (res.ok) {
        const data = await res.json();
        const item = data.items?.[0];
        if (item) {
          const desc = item.snippet?.description || '';
          return {
            source: 'youtube_data_api_v3',
            videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            title: item.snippet?.title || '',
            channel: item.snippet?.channelTitle || '',
            channelId: item.snippet?.channelId || '',
            publishedAt: item.snippet?.publishedAt || '',
            duration: item.contentDetails?.duration || '',
            viewCount: Number(item.statistics?.viewCount || 0),
            likeCount: Number(item.statistics?.likeCount || 0),
            commentCount: Number(item.statistics?.commentCount || 0),
            tags: item.snippet?.tags || [],
            chapters: parseChaptersFromDescription(desc),
            description: desc,
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback: Innertube player endpoint
  const res = await fetchWithTimeout('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: {
        client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'de', gl: 'DE' },
      },
      videoId,
    }),
  });
  const data = await res.json();
  const vd = data?.videoDetails || {};
  const micro = data?.microformat?.playerMicroformatRenderer || {};
  const desc = vd.shortDescription || micro.description?.simpleText || '';
  return {
    source: 'innertube_player',
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: vd.title || '',
    channel: vd.author || '',
    channelId: vd.channelId || '',
    publishedAt: micro.publishDate || micro.uploadDate || '',
    lengthSeconds: Number(vd.lengthSeconds || 0),
    viewCount: Number(vd.viewCount || 0),
    keywords: vd.keywords || [],
    isLiveContent: Boolean(vd.isLiveContent),
    chapters: parseChaptersFromDescription(desc),
    description: desc,
  };
}

async function getVideoTranscript(videoInput, preferredLang = 'de') {
  const videoId = extractVideoId(videoInput);

  // Try ANDROID / IOS / WEB Innertube client contexts to get captionTracks
  const clients = [
    { clientName: 'ANDROID', clientVersion: '19.09.37', androidSdkVersion: 30, hl: preferredLang, gl: 'DE' },
    { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: preferredLang, gl: 'DE' },
  ];

  let captionTracks = null;
  let videoTitle = '';
  for (const client of clients) {
    try {
      const res = await fetchWithTimeout('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: { client }, videoId }),
      });
      if (res.ok) {
        const data = await res.json();
        videoTitle = data?.videoDetails?.title || videoTitle;
        const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(tracks) && tracks.length > 0) {
          captionTracks = tracks;
          break;
        }
      }
    } catch {
      // try next client
    }
  }

  // Fallback: scrape watch page HTML for captionTracks if player API didn't return them
  if (!captionTracks) {
    const pageRes = await fetchWithTimeout(`https://www.youtube.com/watch?v=${videoId}`);
    const html = await pageRes.text();
    const match = html.match(/"captionTracks":\s*(\[.*?\])/);
    if (match) {
      try {
        captionTracks = JSON.parse(match[1]);
      } catch {
        captionTracks = null;
      }
    }
  }

  if (!captionTracks || captionTracks.length === 0) {
    throw new Error(`No captions/transcripts available for video ${videoId}`);
  }

  // Select best language match: preferredLang -> 'de' -> 'en' -> first available
  const langOrder = [preferredLang.toLowerCase(), 'de', 'en'];
  let chosen = null;
  for (const lang of langOrder) {
    chosen = captionTracks.find((t) => (t.languageCode || '').toLowerCase().startsWith(lang));
    if (chosen) break;
  }
  if (!chosen) chosen = captionTracks[0];

  let baseUrl = chosen.baseUrl;
  if (!baseUrl.includes('fmt=')) {
    baseUrl += '&fmt=json3';
  }
  const capRes = await fetchWithTimeout(baseUrl);
  const capText = await capRes.text();

  const segments = [];
  if (capText.trim().startsWith('{')) {
    const json3 = JSON.parse(capText);
    for (const ev of json3.events || []) {
      if (!ev.segs) continue;
      const text = ev.segs.map((s) => s.utf8 || '').join('').replace(/\n+/g, ' ').trim();
      if (text) {
        segments.push({
          startSec: Math.round((ev.tStartMs || 0) / 100) / 10,
          text,
        });
      }
    }
  } else {
    // Parse XML timedtext format
    const regex = /<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = regex.exec(capText)) !== null) {
      const text = decodeHtmlEntities(m[2]).replace(/\n+/g, ' ').trim();
      if (text) {
        segments.push({ startSec: Number(m[1]), text });
      }
    }
  }

  return {
    videoId,
    title: videoTitle,
    language: chosen.languageCode,
    languageName: chosen.name?.simpleText || chosen.name?.runs?.[0]?.text || chosen.languageCode,
    availableLanguages: captionTracks.map((t) => t.languageCode),
    segmentCount: segments.length,
    fullTranscript: segments.map((s) => s.text).join(' '),
    segments: segments.slice(0, 500),
  };
}

async function resolveChannelId(channelInput) {
  const raw = String(channelInput || '').trim();
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(raw)) return raw;

  // If URL or @handle
  let targetUrl = raw;
  if (raw.startsWith('@')) {
    targetUrl = `https://www.youtube.com/${raw}`;
  } else if (!raw.startsWith('http')) {
    targetUrl = `https://www.youtube.com/@${raw}`;
  }

  try {
    const res = await fetchWithTimeout(targetUrl);
    if (res.ok) {
      const html = await res.text();
      const m =
        html.match(/"externalId":"(UC[a-zA-Z0-9_-]{22})"/) ||
        html.match(/channel_id=(UC[a-zA-Z0-9_-]{22})/) ||
        html.match(/"channelId":"(UC[a-zA-Z0-9_-]{22})"/);
      if (m) return m[1];
    }
  } catch {
    // Fallback to search
  }

  const search = await searchVideosApiOrFallback(raw, 3, 'channel');
  const firstChan = search.results.find((r) => r.channelId || r.id?.startsWith('UC'));
  if (firstChan) return firstChan.channelId || firstChan.id;
  throw new Error(`Could not resolve channel_id for "${channelInput}"`);
}

async function getChannelFeed(channelInput, limit = 15) {
  const channelId = await resolveChannelId(channelInput);
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
  const res = await fetchWithTimeout(feedUrl);
  if (!res.ok) {
    throw new Error(`YouTube RSS feed HTTP ${res.status} for channel_id=${channelId}`);
  }
  const xml = await res.text();
  const channelTitleMatch = xml.match(/<title>([\s\S]*?)<\/title>/);
  const channelTitle = channelTitleMatch ? decodeHtmlEntities(channelTitleMatch[1]) : channelId;

  const entries = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = entryRegex.exec(xml)) !== null && entries.length < limit) {
    const block = m[1];
    const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || '';
    const title = decodeHtmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
    const published = block.match(/<published>([^<]+)<\/published>/)?.[1] || '';
    const updated = block.match(/<updated>([^<]+)<\/updated>/)?.[1] || '';
    const views = Number(block.match(/<media:statistics views="(\d+)"/)?.[1] || 0);
    const description = decodeHtmlEntities(
      block.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] || ''
    );
    entries.push({
      videoId,
      title,
      published,
      updated,
      views,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      description: description.slice(0, 500),
    });
  }

  return {
    channelId,
    channelTitle,
    feedUrl,
    count: entries.length,
    videos: entries,
  };
}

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
