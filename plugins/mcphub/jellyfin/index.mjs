import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const JELLYFIN_URL = process.env.JELLYFIN_URL || "http://jellyfin:8096";
const JELLYFIN_API_KEY = process.env.JELLYFIN_API_KEY || "";

const server = new Server(
  {
    name: "jellyfin-mcp",
    version: "1.2.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

async function request(path, options = {}) {
  const url = `${JELLYFIN_URL}${path}`;
  const headers = {
    Authorization: `MediaBrowser Token="${JELLYFIN_API_KEY}"`,
    "Content-Type": "application/json",
    ...options.headers,
  };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    throw new Error(`Jellyfin API error: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "jellyfin_get_system_info",
        description: "Get Jellyfin server system information and status",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "jellyfin_list_users",
        description: "List all users registered in Jellyfin",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "jellyfin_list_libraries",
        description: "List all media libraries/views configured in Jellyfin",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "jellyfin_list_episodes",
        description: "List available episodes currently ready on disk in Jellyfin. Can filter by series name or return all.",
        inputSchema: {
          type: "object",
          properties: {
            seriesName: { type: "string", description: "Optional series name to filter episodes by (e.g. Eminence)" },
            limit: { type: "number", description: "Max episodes to return (default 50)" },
          },
        },
      },
      {
        name: "jellyfin_list_movies",
        description: "List available movies currently ready on disk in Jellyfin.",
        inputSchema: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Max movies to return (default 50)" },
          },
        },
      },
      {
        name: "jellyfin_get_active_sessions",
        description: "List currently active streaming sessions and devices",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "jellyfin_search_media",
        description: "Search for movies, series, or music in Jellyfin library",
        inputSchema: {
          type: "object",
          properties: {
            searchTerm: { type: "string", description: "Search query" },
            limit: { type: "number", description: "Max results (default 10)" },
          },
          required: ["searchTerm"],
        },
      },
      {
        name: "jellyfin_restart_server",
        description: "Restart Jellyfin Server instance",
        inputSchema: { type: "object", properties: {} },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    switch (name) {
      case "jellyfin_get_system_info": {
        const info = await request("/System/Info");
        return { content: [{ type: "text", text: JSON.stringify(info, null, 2) }] };
      }
      case "jellyfin_list_users": {
        const users = await request("/Users");
        return { content: [{ type: "text", text: JSON.stringify(users, null, 2) }] };
      }
      case "jellyfin_list_libraries": {
        const views = await request("/Library/MediaFolders");
        return { content: [{ type: "text", text: JSON.stringify(views, null, 2) }] };
      }
      case "jellyfin_list_episodes": {
        const limit = args?.limit || 50;
        let parentIdParam = "";
        if (args?.seriesName) {
          const sRes = await request(`/Items?searchTerm=${encodeURIComponent(args.seriesName)}&IncludeItemTypes=Series&Recursive=true&Limit=1`);
          if (sRes.Items && sRes.Items.length > 0) {
            parentIdParam = `&ParentId=${sRes.Items[0].Id}`;
          }
        }
        const path = `/Items?IncludeItemTypes=Episode&Recursive=true&Fields=SeriesName,IndexNumber,ParentIndexNumber&Limit=${limit}${parentIdParam}`;
        const data = await request(path);
        const simplified = {
          totalCount: data.TotalRecordCount,
          episodes: (data.Items || []).map(item => ({
            series: item.SeriesName,
            season: item.ParentIndexNumber,
            episode: item.IndexNumber,
            title: item.Name,
          })),
        };
        return { content: [{ type: "text", text: JSON.stringify(simplified, null, 2) }] };
      }
      case "jellyfin_list_movies": {
        const limit = args?.limit || 50;
        const path = `/Items?IncludeItemTypes=Movie&Recursive=true&Fields=ProductionYear&Limit=${limit}`;
        const data = await request(path);
        const simplified = {
          totalCount: data.TotalRecordCount,
          movies: (data.Items || []).map(item => ({
            title: item.Name,
            year: item.ProductionYear,
          })),
        };
        return { content: [{ type: "text", text: JSON.stringify(simplified, null, 2) }] };
      }
      case "jellyfin_get_active_sessions": {
        const sessions = await request("/Sessions");
        return { content: [{ type: "text", text: JSON.stringify(sessions, null, 2) }] };
      }
      case "jellyfin_search_media": {
        const limit = args?.limit || 10;
        const res = await request(
          `/Items?searchTerm=${encodeURIComponent(args.searchTerm)}&Limit=${limit}&Recursive=true`
        );
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
      }
      case "jellyfin_restart_server": {
        await request("/System/Restart", { method: "POST" });
        return { content: [{ type: "text", text: "Restart signal sent to Jellyfin." }] };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: err.message }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
