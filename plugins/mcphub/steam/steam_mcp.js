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
      // Ignore read errors
    }
  }
}
loadEnvSecrets();

const STEAM_API_KEY = process.env.STEAM_API_KEY || '';
const STEAM_ID = process.env.STEAM_ID || '';
const STEAM_API_BASE = 'https://api.steampowered.com';

const server = new Server(
  { name: 'steam', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function callSteamApi(interfaceName, methodName, version, params = {}) {
  if (!STEAM_API_KEY) {
    throw new Error('STEAM_API_KEY is not configured in environment or .env.secrets');
  }

  const query = new URLSearchParams({
    key: STEAM_API_KEY,
    format: 'json',
    ...params,
  });

  const url = `${STEAM_API_BASE}/${interfaceName}/${methodName}/${version}/?${query.toString()}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Steam API error HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    return await res.json();
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'steam_get_profile',
      description: 'Get Steam profile summaries for the authenticated user or any specified Steam ID (online state, avatar, current game name).',
      inputSchema: {
        type: 'object',
        properties: {
          steam_id: { type: 'string', description: 'Steam 64-bit ID (defaults to configured STEAM_ID)' },
        },
      },
    },
    {
      name: 'steam_get_owned_games',
      description: 'Get list of owned games with total playtime in hours and minutes.',
      inputSchema: {
        type: 'object',
        properties: {
          steam_id: { type: 'string', description: 'Steam 64-bit ID (defaults to configured STEAM_ID)' },
          limit: { type: 'number', description: 'Max games to return (default: 50)' },
        },
      },
    },
    {
      name: 'steam_get_recently_played',
      description: 'Get games played in the last 2 weeks with playtime stats.',
      inputSchema: {
        type: 'object',
        properties: {
          steam_id: { type: 'string', description: 'Steam 64-bit ID (defaults to configured STEAM_ID)' },
        },
      },
    },
    {
      name: 'steam_get_friend_list',
      description: 'Get friend list for a Steam profile.',
      inputSchema: {
        type: 'object',
        properties: {
          steam_id: { type: 'string', description: 'Steam 64-bit ID (defaults to configured STEAM_ID)' },
        },
      },
    },
    {
      name: 'steam_get_player_achievements',
      description: 'Get unlocked achievements and progress for a specific game.',
      inputSchema: {
        type: 'object',
        properties: {
          app_id: { type: 'number', description: 'Steam App ID of the game' },
          steam_id: { type: 'string', description: 'Steam 64-bit ID (defaults to configured STEAM_ID)' },
        },
        required: ['app_id'],
      },
    },
    {
      name: 'steam_get_game_news',
      description: 'Get the latest news and patch notes for a Steam game by App ID.',
      inputSchema: {
        type: 'object',
        properties: {
          app_id: { type: 'number', description: 'Steam App ID of the game' },
          count: { type: 'number', default: 3, description: 'Number of news items to fetch (default: 3)' },
        },
        required: ['app_id'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  const targetSteamId = String(args.steam_id || STEAM_ID).trim();

  try {
    let result = null;

    switch (name) {
      case 'steam_get_profile': {
        if (!targetSteamId) throw new Error('No steam_id provided or configured.');
        const data = await callSteamApi('ISteamUser', 'GetPlayerSummaries', 'v0002', {
          steamids: targetSteamId,
        });
        const players = data?.response?.players || [];
        result = players.length > 0 ? players[0] : { message: 'Player not found' };
        break;
      }
      case 'steam_get_owned_games': {
        if (!targetSteamId) throw new Error('No steam_id provided or configured.');
        const data = await callSteamApi('IPlayerService', 'GetOwnedGames', 'v0001', {
          steamid: targetSteamId,
          include_appinfo: 'true',
          include_played_free_games: 'true',
        });
        let games = data?.response?.games || [];
        games.sort((a, b) => (b.playtime_forever || 0) - (a.playtime_forever || 0));
        const limit = Number(args.limit || 50);
        const mapped = games.slice(0, limit).map((g) => ({
          appid: g.appid,
          name: g.name,
          playtime_forever_hours: Math.round(((g.playtime_forever || 0) / 60) * 10) / 10,
          playtime_2weeks_hours: Math.round(((g.playtime_2weeks || 0) / 60) * 10) / 10,
        }));
        result = {
          game_count: data?.response?.game_count || games.length,
          returned: mapped.length,
          games: mapped,
        };
        break;
      }
      case 'steam_get_recently_played': {
        if (!targetSteamId) throw new Error('No steam_id provided or configured.');
        const data = await callSteamApi('IPlayerService', 'GetRecentlyPlayedGames', 'v0001', {
          steamid: targetSteamId,
        });
        const games = data?.response?.games || [];
        result = {
          total_count: data?.response?.total_count || games.length,
          games: games.map((g) => ({
            appid: g.appid,
            name: g.name,
            playtime_2weeks_hours: Math.round(((g.playtime_2weeks || 0) / 60) * 10) / 10,
            playtime_forever_hours: Math.round(((g.playtime_forever || 0) / 60) * 10) / 10,
          })),
        };
        break;
      }
      case 'steam_get_friend_list': {
        if (!targetSteamId) throw new Error('No steam_id provided or configured.');
        const data = await callSteamApi('ISteamUser', 'GetFriendList', 'v0001', {
          steamid: targetSteamId,
          relationship: 'friend',
        });
        result = data?.friendslist || { message: 'Friend list is private or empty' };
        break;
      }
      case 'steam_get_player_achievements': {
        if (!targetSteamId) throw new Error('No steam_id provided or configured.');
        const appId = Number(args.app_id);
        if (!appId) throw new Error('app_id is required');
        const data = await callSteamApi('ISteamUserStats', 'GetPlayerAchievements', 'v0001', {
          appid: String(appId),
          steamid: targetSteamId,
        });
        result = data?.playerstats || { message: 'Achievements unavailable or private' };
        break;
      }
      case 'steam_get_game_news': {
        const appId = Number(args.app_id);
        if (!appId) throw new Error('app_id is required');
        const count = Number(args.count || 3);
        const data = await callSteamApi('ISteamNews', 'GetNewsForApp', 'v0002', {
          appid: String(appId),
          count: String(count),
          maxlength: '500',
        });
        result = data?.appnews?.newsitems || [];
        break;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return {
      content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Steam MCP Error: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
