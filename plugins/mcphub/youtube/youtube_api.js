import {
  YOUTUBE_API_KEY,
  decodeHtmlEntities,
  extractVideoId,
  fetchWithTimeout,
  getGoogleAccessToken,
  parseChaptersFromDescription,
} from './youtube_utils.js';

export async function searchVideosApiOrFallback(query, maxResults = 10, type = 'video') {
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

export async function getVideoDetails(videoInput) {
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

export async function getVideoTranscript(videoInput, preferredLang = 'de') {
  const videoId = extractVideoId(videoInput);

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

export async function getChannelFeed(channelInput, limit = 15) {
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
