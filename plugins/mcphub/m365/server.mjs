import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const TENANT_ID = process.env.AZURE_TENANT_ID || "5145d7f4-54a9-401f-95c7-1b302e4a310f";
const CLIENT_ID = process.env.AZURE_CLIENT_ID || "128c94e2-274e-4e09-b099-4324a7fb3050";
const CLIENT_SECRET = process.env.AZURE_CLIENT_SECRET || "";

let cachedToken = null;
let tokenExpiresAt = 0;

async function getAccessToken() {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt > now + 60000) {
    return cachedToken;
  }
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    scope: "https://graph.microsoft.com/.default",
    client_secret: CLIENT_SECRET,
    grant_type: "client_credentials"
  });
  const res = await fetch(`https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Graph Token Error (${res.status}): ${err}`);
  }
  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = now + (data.expires_in * 1000);
  return cachedToken;
}

async function graphRequest(endpoint, method = "GET", payload = null) {
  const token = await getAccessToken();
  const url = endpoint.startsWith("http") ? endpoint : `https://graph.microsoft.com/v1.0${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;
  const options = {
    method,
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    }
  };
  if (payload && (method === "POST" || method === "PATCH" || method === "PUT")) {
    options.body = typeof payload === "string" ? payload : JSON.stringify(payload);
  }
  const res = await fetch(url, options);
  if (!res.ok) {
    const err = await res.text();
    return { error: `HTTP ${res.status}: ${err}` };
  }
  if (res.status === 204) return { success: true };
  return await res.json();
}

const server = new Server(
  { name: "m365-graph", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "m365_graph_query",
        description: "Execute any direct Microsoft Graph API call (v1.0 or beta) with tenant admin application permissions. Supports GET, POST, PATCH, DELETE for SharePoint, Teams, Users, Mail, Groups, Policies.",
        inputSchema: {
          type: "object",
          properties: {
            endpoint: {
              type: "string",
              description: "Graph API path, e.g. /users, /sites/root, /groups, /me/messages"
            },
            method: {
              type: "string",
              enum: ["GET", "POST", "PATCH", "PUT", "DELETE"],
              default: "GET"
            },
            body: {
              type: "object",
              description: "Optional JSON payload for POST/PATCH/PUT requests"
            }
          },
          required: ["endpoint"]
        }
      },
      {
        name: "m365_list_users",
        description: "List users in the Microsoft 365 developer tenant with profile info, roles and email addresses.",
        inputSchema: {
          type: "object",
          properties: {
            top: { type: "integer", description: "Number of users to fetch (default: 25)", default: 25 }
          }
        }
      },
      {
        name: "m365_get_sharepoint_root",
        description: "Get root SharePoint site information and drive metadata in the tenant.",
        inputSchema: { type: "object", properties: {} }
      },
      {
        name: "m365_list_groups_and_teams",
        description: "List Microsoft 365 Groups and Teams in the developer tenant.",
        inputSchema: {
          type: "object",
          properties: {
            top: { type: "integer", default: 25 }
          }
        }
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    if (name === "m365_graph_query") {
      const res = await graphRequest(args.endpoint, args.method || "GET", args.body);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    if (name === "m365_list_users") {
      const top = args?.top || 25;
      const res = await graphRequest(`/users?$top=${top}&$select=id,displayName,userPrincipalName,mail,jobTitle,accountEnabled`);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    if (name === "m365_get_sharepoint_root") {
      const res = await graphRequest("/sites/root");
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    if (name === "m365_list_groups_and_teams") {
      const top = args?.top || 25;
      const res = await graphRequest(`/groups?$top=${top}&$select=id,displayName,description,mail,groupTypes,resourceProvisioningOptions`);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: `M365 Tool Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
