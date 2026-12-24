#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const VAULTWARDEN_URL = process.env.VAULTWARDEN_URL || "http://localhost";
const BW_CLIENTID = process.env.BW_CLIENTID;
const BW_CLIENTSECRET = process.env.BW_CLIENTSECRET;
const BW_PASSWORD = process.env.BW_PASSWORD;
const ALLOWED_COLLECTION_ID = process.env.BW_ALLOWED_COLLECTION_ID || "";

let sessionKey = null;

async function runBw(args, env = {}, stdinData = null) {
  const customEnv = {
    ...process.env,
    BW_CLIENTID,
    BW_CLIENTSECRET,
    ...env,
  };
  if (sessionKey) {
    customEnv.BW_SESSION = sessionKey;
  }

  const fullArgs = args.includes("--nointeraction") ? [...args] : [...args, "--nointeraction"];
  return new Promise((resolve, reject) => {
    const child = execFile("/app/data/node_modules/.bin/bw", fullArgs, { env: customEnv, maxBuffer: 10 * 1024 * 1024, timeout: 25000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || stdout || error.message));
      } else {
        resolve({ stdout, stderr });
      }
    });

    if (stdinData && child.stdin) {
      child.stdin.write(stdinData);
      child.stdin.end();
    }
  });
}

let lastSync = 0;
async function ensureLoggedIn() {
  if (!BW_CLIENTID || !BW_CLIENTSECRET) {
    throw new Error("BW_CLIENTID oder BW_CLIENTSECRET fehlen in der Umgebung.");
  }
  if (!sessionKey) {
    try {
      await runBw(["config", "server", VAULTWARDEN_URL]);
    } catch (e) {}
    try {
      await runBw(["login", "--apikey"]);
    } catch (e) {}
    if (BW_PASSWORD) {
      try {
        const { stdout } = await runBw(["unlock", "--passwordenv", "BW_PASSWORD", "--raw"], { BW_PASSWORD });
        sessionKey = stdout.trim();
      } catch (e) {}
    }
  }
  if (Date.now() - lastSync > 300000) {
    try {
      await runBw(["sync", "--nointeraction"]);
      lastSync = Date.now();
    } catch (e) {}
  }
}

const server = new Server(
  {
    name: "vaultwarden",
    version: "2.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "vaultwarden_list_items",
        description: "Listet freigegebene Einträge (Name, ID, Organisation, Collection, Username, Custom Fields) im Vaultwarden-Tresor auf.",
        inputSchema: {
          type: "object",
          properties: {
            search: {
              type: "string",
              description: "Optionaler Suchbegriff nach Name/Service.",
            },
          },
        },
      },
      {
        name: "vaultwarden_get_item",
        description: "Ruft alle Details (Passwort, Username, Custom Fields, Notizen, URIs) zu einem Eintrag anhand ID oder Namen ab.",
        inputSchema: {
          type: "object",
          properties: {
            id_or_name: {
              type: "string",
              description: "ID oder exakter Name des Eintrags.",
            },
          },
          required: ["id_or_name"],
        },
      },
      {
        name: "vaultwarden_create_item",
        description: "Erstellt ein neues Login-Item oder Secure Note in Vaultwarden in der SmartLife Collection.",
        inputSchema: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Name des Eintrags (z.B. 'GitHub Hermes Bot').",
            },
            username: {
              type: "string",
              description: "Optionaler Benutzername/Client-ID.",
            },
            password: {
              type: "string",
              description: "Kennwort oder Secret/Token.",
            },
            notes: {
              type: "string",
              description: "Optionale Notizen.",
            },
            uri: {
              type: "string",
              description: "Optionale URL.",
            },
            fields: {
              type: "array",
              description: "Optionale benutzerdefinierte Felder [{name: string, value: string, type: 0|1}] (type 0=Text, 1=Hidden).",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  value: { type: "string" },
                  type: { type: "integer", default: 0 }
                },
                required: ["name", "value"]
              }
            }
          },
          required: ["name"]
        },
      },
      {
        name: "vaultwarden_edit_item",
        description: "Bearbeitet ein bestehendes Item in Vaultwarden (Username, Passwort, Notizen, Custom Fields).",
        inputSchema: {
          type: "object",
          properties: {
            id_or_name: {
              type: "string",
              description: "ID oder Name des existierenden Eintrags.",
            },
            name: {
              type: "string",
              description: "Neuer Name des Eintrags (falls Änderung gewünscht).",
            },
            username: {
              type: "string",
              description: "Neuer Benutzername.",
            },
            password: {
              type: "string",
              description: "Neues Kennwort/Token.",
            },
            notes: {
              type: "string",
              description: "Neue Notizen.",
            },
            fields: {
              type: "array",
              description: "Optionale benutzerdefinierte Felder [{name: string, value: string, type: 0|1}].",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  value: { type: "string" },
                  type: { type: "integer", default: 0 }
                },
                required: ["name", "value"]
              }
            }
          },
          required: ["id_or_name"]
        },
      },
      {
        name: "vaultwarden_generate_password",
        description: "Generiert ein kryptografisch sicheres Passwort über Bitwarden CLI.",
        inputSchema: {
          type: "object",
          properties: {
            length: {
              type: "integer",
              description: "Länge des Passworts (Default: 32).",
              default: 32
            },
            special: {
              type: "boolean",
              description: "Sonderzeichen einschließen (Default: true).",
              default: true
            }
          }
        }
      },
      {
        name: "vaultwarden_get_totp",
        description: "Generiert den aktuellen 2FA/TOTP-Token für ein Item mit hinterlegtem Authenticator Key.",
        inputSchema: {
          type: "object",
          properties: {
            id_or_name: {
              type: "string",
              description: "ID oder Name des Eintrags.",
            }
          },
          required: ["id_or_name"]
        }
      },
      {
        name: "vaultwarden_delete_item",
        description: "Löscht einen Eintrag aus dem Vaultwarden-Tresor.",
        inputSchema: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Eindeutige ID des zu löschenden Eintrags.",
            }
          },
          required: ["id"]
        }
      },
      {
        name: "vaultwarden_sync_now",
        description: "Forciert einen sofortigen Tresor-Sync gegen den Vaultwarden-Server.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      }
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    await ensureLoggedIn();

    if (name === "vaultwarden_list_items") {
      const bwArgs = ["list", "items"];
      if (args?.search) {
        bwArgs.push("--search", args.search, "--nointeraction");
      }
      if (ALLOWED_COLLECTION_ID) {
        bwArgs.push("--collectionid", ALLOWED_COLLECTION_ID);
      }
      const { stdout } = await runBw(bwArgs);
      const items = JSON.parse(stdout || "[]");
      const sanitized = items.map((it) => ({
        id: it.id,
        name: it.name,
        notes: it.notes,
        collectionIds: it.collectionIds,
        organizationId: it.organizationId,
        username: it.login?.username,
        uris: it.login?.uris?.map((u) => u.uri),
        fields: it.fields?.map(f => ({ name: f.name, value: f.value, type: f.type }))
      }));
      return {
        content: [{ type: "text", text: JSON.stringify(sanitized, null, 2) }],
      };
    }

    if (name === "vaultwarden_get_item" || name === "vaultwarden_get_password") {
      const { id_or_name } = args;
      const { stdout } = await runBw(["get", "item", id_or_name]);
      const item = JSON.parse(stdout);

      if (ALLOWED_COLLECTION_ID && (!item.collectionIds || !item.collectionIds.includes(ALLOWED_COLLECTION_ID))) {
        throw new Error("Zugriff verweigert: Dieser Eintrag gehört nicht zur freigegebenen Hermes-Collection.");
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                id: item.id,
                name: item.name,
                username: item.login?.username,
                password: item.login?.password,
                totp: item.login?.totp,
                uris: item.login?.uris?.map((u) => u.uri),
                notes: item.notes,
                fields: item.fields
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (name === "vaultwarden_create_item") {
      const templateRes = await runBw(["get", "template", "item"]);
      const item = JSON.parse(templateRes.stdout);

      item.name = args.name;
      item.type = 1; // login
      item.notes = args.notes || "";
      if (ALLOWED_COLLECTION_ID) {
        item.collectionIds = [ALLOWED_COLLECTION_ID];
        // Fetch org ID
        try {
          const syncRes = await runBw(["sync", "--nointeraction"]);
          const orgRes = await runBw(["get", "organization", "SmartLife"]);
          const org = JSON.parse(orgRes.stdout);
          item.organizationId = org.id;
        } catch(e) {
          item.organizationId = "232f08b5-e017-4459-a9ea-c16e9b20191c";
        }
      }

      item.login = {
        username: args.username || "",
        password: args.password || "",
        uris: args.uri ? [{ uri: args.uri, match: null }] : []
      };

      if (args.fields && Array.isArray(args.fields)) {
        item.fields = args.fields.map(f => ({
          name: f.name,
          value: f.value,
          type: f.type !== undefined ? f.type : 0
        }));
      }

      const encodeRes = await runBw(["encode"], {}, JSON.stringify(item));
      const createRes = await runBw(["create", "item", encodeRes.stdout.trim()]);
      const created = JSON.parse(createRes.stdout);

      return {
        content: [{ type: "text", text: `Item erfolgreich angelegt:\n${JSON.stringify({ id: created.id, name: created.name }, null, 2)}` }]
      };
    }

    if (name === "vaultwarden_edit_item") {
      const { id_or_name } = args;
      const getRes = await runBw(["get", "item", id_or_name]);
      const item = JSON.parse(getRes.stdout);

      if (ALLOWED_COLLECTION_ID && (!item.collectionIds || !item.collectionIds.includes(ALLOWED_COLLECTION_ID))) {
        throw new Error("Zugriff verweigert: Dieser Eintrag gehört nicht zur freigegebenen Hermes-Collection.");
      }

      if (args.name) item.name = args.name;
      if (args.notes !== undefined) item.notes = args.notes;
      if (!item.login) item.login = {};
      if (args.username !== undefined) item.login.username = args.username;
      if (args.password !== undefined) item.login.password = args.password;

      if (args.fields && Array.isArray(args.fields)) {
        item.fields = args.fields.map(f => ({
          name: f.name,
          value: f.value,
          type: f.type !== undefined ? f.type : 0
        }));
      }

      const encodeRes = await runBw(["encode"], {}, JSON.stringify(item));
      const editRes = await runBw(["edit", "item", item.id, encodeRes.stdout.trim()]);
      const edited = JSON.parse(editRes.stdout);

      return {
        content: [{ type: "text", text: `Item erfolgreich aktualisiert:\n${JSON.stringify({ id: edited.id, name: edited.name }, null, 2)}` }]
      };
    }

    if (name === "vaultwarden_generate_password") {
      const len = args.length || 32;
      const bwArgs = ["generate", "-l", String(len), "-u", "-l", "-n"];
      if (args.special !== false) {
        bwArgs.push("-s");
      }
      const { stdout } = await runBw(bwArgs);
      return {
        content: [{ type: "text", text: stdout.trim() }]
      };
    }

    if (name === "vaultwarden_get_totp") {
      const { stdout } = await runBw(["get", "totp", args.id_or_name]);
      return {
        content: [{ type: "text", text: stdout.trim() }]
      };
    }

    if (name === "vaultwarden_delete_item") {
      const getRes = await runBw(["get", "item", args.id]);
      const item = JSON.parse(getRes.stdout);

      if (ALLOWED_COLLECTION_ID && (!item.collectionIds || !item.collectionIds.includes(ALLOWED_COLLECTION_ID))) {
        throw new Error("Zugriff verweigert: Dieser Eintrag gehört nicht zur freigegebenen Hermes-Collection.");
      }

      await runBw(["delete", "item", args.id]);
      return {
        content: [{ type: "text", text: `Item ${args.id} erfolgreich gelöscht.` }]
      };
    }

    if (name === "vaultwarden_sync_now") {
      await runBw(["sync", "--nointeraction"]);
      return {
        content: [{ type: "text", text: "Vaultwarden Sync erfolgreich durchgeführt." }]
      };
    }

    throw new Error(`Unbekanntes Tool: ${name}`);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text", text: `Fehler: ${err.message}` }],
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
