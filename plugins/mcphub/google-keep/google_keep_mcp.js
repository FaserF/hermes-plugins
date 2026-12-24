import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const KEEP_EMAIL = process.env.GOOGLE_KEEP_EMAIL || 'fabianseitz98@gmail.com';
const ENV_PATHS = ['/opt/docker/stacks/jarvis/.env', '/host/opt/docker/stacks/jarvis/.env'];
const ANDROID_ID = process.env.GOOGLE_KEEP_ANDROID_ID || '';
const CLIENT_SIG = process.env.GOOGLE_KEEP_CLIENT_SIG || (ANDROID_ID ? `${ANDROID_ID}54f8b19af05ec6562ced5788` : '');
const KEEP_API_URL = 'https://www.googleapis.com/notes/v1/changes';
const AUTH_URL = 'https://android.clients.google.com/auth';
const SCOPES = 'oauth2:https://www.googleapis.com/auth/memento https://www.googleapis.com/auth/reminders';
const VALID_COLORS = new Set([
  'DEFAULT', 'RED', 'ORANGE', 'YELLOW', 'GREEN', 'TEAL', 'BLUE', 'CERULEAN', 'PURPLE', 'PINK', 'BROWN', 'GRAY',
]);

let cachedAuthToken = null;
let cachedAuthExpiryMs = 0;
const sessionId = `s--${Date.now()}--${Math.floor(1000000000 + Math.random() * 9000000000)}`;

const server = new Server({ name: 'google-keep', version: '1.0.0' }, { capabilities: { tools: {} } });

let cachedMasterToken = null;

async function fetchMasterTokenFromHA() {
  const haUrl = process.env.HA_MCP_URL;
  if (!haUrl) {
    throw new Error('HA_MCP_URL environment variable is missing.');
  }
  try {
    const payload = { jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: 'ha_get_integration', arguments: { domain: 'google_home' } } };
    const res = await fetch(haUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' }, body: JSON.stringify(payload) });
    if (!res.ok) return null;
    const raw = await res.text();
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        const obj = JSON.parse(line.slice(5).trim());
        for (const c of obj?.result?.content || []) {
          if (c.text) {
            const data = JSON.parse(c.text);
            for (const e of data.entries || []) {
              const tok = e.options?.master_token || e.data?.master_token;
              if (tok && String(tok).startsWith('aas_et/')) return String(tok).trim();
            }
          }
        }
      }
    }
  } catch { /* ignore */ }
  return null;
}

async function persistMasterToken(newToken) {
  if (!newToken) return;
  cachedMasterToken = newToken;
  process.env.GOOGLE_MASTER_TOKEN = newToken;
  for (const p of ENV_PATHS) {
    try {
      const content = await fs.readFile(p, 'utf8');
      let updated = false;
      const lines = content.split(/\r?\n/).map((l) => {
        if (l.trim().startsWith('GOOGLE_MASTER_TOKEN=')) { updated = true; return `GOOGLE_MASTER_TOKEN="${newToken}"`; }
        return l;
      });
      if (!updated) lines.push(`GOOGLE_MASTER_TOKEN="${newToken}"`);
      await fs.writeFile(p, lines.join('\n'), 'utf8');
    } catch { /* ignore */ }
  }
}

async function resolveMasterToken(forceHA = false) {
  if (!forceHA) {
    if (cachedMasterToken) return cachedMasterToken;
    if (process.env.GOOGLE_MASTER_TOKEN) return (cachedMasterToken = process.env.GOOGLE_MASTER_TOKEN.trim());
    for (const p of ENV_PATHS) {
      try {
        const content = await fs.readFile(p, 'utf8');
        for (const line of content.split(/\r?\n/)) {
          const t = line.trim();
          if (t.startsWith('GOOGLE_MASTER_TOKEN=')) return (cachedMasterToken = t.slice(20).trim().replace(/^["']|["']$/g, ''));
        }
      } catch { /* ignore */ }
    }
  }
  const haTok = await fetchMasterTokenFromHA();
  if (haTok) {
    await persistMasterToken(haTok);
    return haTok;
  }
  if (cachedMasterToken) return cachedMasterToken;
  throw new Error('GOOGLE_MASTER_TOKEN could not be resolved from environment, .env, or Home Assistant google_home');
}

async function getKeepOAuthToken(forceRefresh = false) {
  if (!forceRefresh && cachedAuthToken && Date.now() < cachedAuthExpiryMs - 60000) return cachedAuthToken;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const masterToken = await resolveMasterToken(attempt === 2);
    const params = new URLSearchParams({
      accountType: 'HOSTED_OR_GOOGLE',
      Email: KEEP_EMAIL,
      has_permission: '1',
      EncryptedPasswd: masterToken,
      service: SCOPES,
      source: 'android',
      androidId: ANDROID_ID,
      app: 'com.google.android.keep',
      client_sig: CLIENT_SIG,
      device_country: 'de',
      operatorCountry: 'de',
      lang: 'de',
      sdk_version: '17',
      google_play_services_version: '240913000',
    });
    const res = await fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'User-Agent': 'GoogleAuth/1.4 (generic_x86 KK)', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });
    const text = await res.text();
    const parsed = {};
    for (const line of text.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) parsed[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    if (parsed.Auth) {
      cachedAuthToken = parsed.Auth;
      cachedAuthExpiryMs = Date.now() + Number(parsed.ExpiresInDurationSec || 3600) * 1000;
      return cachedAuthToken;
    }
    if (attempt === 1) {
      const haTok = await fetchMasterTokenFromHA();
      if (haTok) {
        await persistMasterToken(haTok);
        continue;
      }
    }
    throw new Error(`Google gpsoauth exchange failed: ${parsed.Error || text.slice(0, 200)}`);
  }
}

const nowIsoMillis = () => new Date().toISOString();
const generateNodeId = () => `${Date.now().toString(16)}.${crypto.randomBytes(8).toString('hex')}`;
const generateLabelId = () => `tag.${crypto.randomBytes(6).toString('hex')}.${Date.now().toString(16)}`;
const isTimestampActive = (tsStr) => Boolean(tsStr && !tsStr.startsWith('1970-01-01'));

async function callKeepChanges(nodes = [], targetVersion = undefined, labels = undefined) {
  let token = await getKeepOAuthToken(false);
  const payload = {
    nodes,
    clientTimestamp: nowIsoMillis(),
    requestHeader: {
      clientSessionId: sessionId,
      clientPlatform: 'ANDROID',
      clientVersion: { major: '9', minor: '9', build: '9', revision: '9' },
      capabilities: ['NC', 'PI', 'LB', 'AN', 'SH', 'DR', 'TR', 'IN', 'SNB', 'MI', 'CO'].map((type) => ({ type })),
    },
  };
  if (targetVersion) payload.targetVersion = targetVersion;
  if (labels && labels.length > 0) payload.userInfo = { labels };

  const sendReq = (tok) =>
    fetch(KEEP_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `OAuth ${tok}`,
        'Content-Type': 'application/json',
        'User-Agent': 'x-gkeepapi/0.17.1 (https://github.com/kiwiz/gkeepapi)',
      },
      body: JSON.stringify(payload),
    });

  let res = await sendReq(token);
  if (res.status === 401) {
    token = await getKeepOAuthToken(true);
    res = await sendReq(token);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(`Google Keep API Error (${res.status}): ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function fetchStructuredNotes() {
  const raw = await callKeepChanges([]);
  const allNodes = raw.nodes || [];
  const rawLabels = raw.userInfo?.labels || [];
  const labelsById = {};
  const labelsByName = {};
  for (const l of rawLabels) {
    if (l.mainId && l.name && !isTimestampActive(l.timestamps?.deleted)) {
      labelsById[l.mainId] = l;
      labelsByName[l.name.toLowerCase()] = l;
    }
  }
  const topNodes = [];
  const childrenByParent = {};
  for (const n of allNodes) {
    if (isTimestampActive(n.timestamps?.deleted)) continue;
    if (n.parentId === 'root' && (n.type === 'NOTE' || n.type === 'LIST')) topNodes.push(n);
    else if (n.parentId && n.type === 'LIST_ITEM') (childrenByParent[n.parentId] ??= []).push(n);
  }

  const notes = topNodes.map((n) => {
    const children = (childrenByParent[n.id] || []).sort((a, b) => Number(b.sortValue || 0) - Number(a.sortValue || 0));
    const labelNames = (n.labelIds || [])
      .filter((l) => !isTimestampActive(l.deleted))
      .map((l) => labelsById[l.labelId]?.name || l.labelId);
    const isList = n.type === 'LIST';
    const textBody = isList
      ? children.map((c) => `${c.checked ? '[x]' : '[ ]'} ${c.text || ''}`).join('\n')
      : children.map((c) => c.text || '').join('\n') || n.text || '';

    return {
      id: n.id,
      serverId: n.serverId || null,
      type: n.type,
      title: n.title || '',
      text: textBody,
      items: isList
        ? children.map((c) => ({ id: c.id, serverId: c.serverId || null, text: c.text || '', checked: Boolean(c.checked), sortValue: c.sortValue, raw: c }))
        : [],
      childrenRaw: children,
      pinned: Boolean(n.isPinned),
      archived: Boolean(n.isArchived),
      trashed: isTimestampActive(n.timestamps?.trashed),
      color: n.color || 'DEFAULT',
      labels: labelNames,
      created: n.timestamps?.created || null,
      updated: n.timestamps?.updated || null,
      url: `https://keep.google.com/u/0/#${n.type}/${n.id}`,
      raw: n,
    };
  });

  notes.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : String(b.updated || '').localeCompare(String(a.updated || ''))));
  return { notes, labelsById, labelsByName, rawLabels, toVersion: raw.toVersion };
}

function formatNoteOutput(n) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    text: n.text,
    items: n.type === 'LIST' ? n.items.map(({ id, text, checked }) => ({ id, text, checked })) : undefined,
    pinned: n.pinned,
    archived: n.archived,
    trashed: n.trashed,
    color: n.color,
    labels: n.labels,
    updated: n.updated,
    url: n.url,
  };
}

function buildBaseNode({ id, type, parentId, serverId, parentServerId, title, text, checked, pinned, archived, color, sortValue, labelIds, timestamps, baseVersion }) {
  const now = nowIsoMillis();
  const node = {
    id,
    kind: 'notes#node',
    type,
    parentId,
    sortValue: String(sortValue ?? Math.floor(1000000000 + Math.random() * 8999999999)),
    text: text ?? '',
    timestamps: {
      kind: 'notes#timestamps',
      created: timestamps?.created || now,
      updated: now,
      trashed: timestamps?.trashed || '1970-01-01T00:00:00.000Z',
      userEdited: now,
      deleted: timestamps?.deleted || '1970-01-01T00:00:00.000Z',
    },
    nodeSettings: { newListItemPlacement: 'BOTTOM', checkedListItemsPolicy: 'GRAVEYARD', graveyardState: 'EXPANDED' },
    annotationsGroup: { kind: 'notes#annotationsGroup' },
  };
  if (serverId) node.serverId = serverId;
  if (baseVersion !== undefined) node.baseVersion = baseVersion;
  if (parentId === 'root') {
    node.title = title ?? '';
    node.color = VALID_COLORS.has(String(color || '').toUpperCase()) ? String(color).toUpperCase() : 'DEFAULT';
    node.isPinned = Boolean(pinned);
    node.isArchived = Boolean(archived);
    node.collaborators = [];
    if (labelIds?.length) node.labelIds = labelIds;
  } else {
    node.checked = Boolean(checked);
    node.superListItemId = null;
    if (parentServerId) node.parentServerId = parentServerId;
  }
  return node;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'keep_list_notes',
      description: 'List active, pinned, or archived Google Keep notes and checklists with labels and items.',
      inputSchema: {
        type: 'object',
        properties: {
          include_archived: { type: 'boolean', default: false },
          include_trashed: { type: 'boolean', default: false },
          pinned_only: { type: 'boolean', default: false },
          limit: { type: 'number', default: 50 },
        },
      },
    },
    {
      name: 'keep_search_notes',
      description: 'Search Google Keep notes and checklists by query text, label, color, or note type (NOTE / LIST).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Case-insensitive search term' },
          label: { type: 'string', description: 'Optional label name filter' },
          color: { type: 'string', description: 'Optional color filter (DEFAULT, RED, ORANGE, YELLOW, GREEN, TEAL, BLUE, CERULEAN, PURPLE, PINK, BROWN, GRAY)' },
          type: { type: 'string', enum: ['NOTE', 'LIST'] },
          include_archived: { type: 'boolean', default: true },
        },
      },
    },
    {
      name: 'keep_create_note',
      description: 'Create a new text note or checklist in Google Keep.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          text: { type: 'string', description: 'Text content for a standard NOTE' },
          checklist_items: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, checked: { type: 'boolean', default: false } }, required: ['text'] } },
          pinned: { type: 'boolean', default: false },
          archived: { type: 'boolean', default: false },
          color: { type: 'string', default: 'DEFAULT' },
          labels: { type: 'array', items: { type: 'string' } },
        },
        required: ['title'],
      },
    },
    {
      name: 'keep_update_note',
      description: 'Update an existing Google Keep note or checklist: append/replace text, add checklist items, check/uncheck items, or update title/pin/color.',
      inputSchema: {
        type: 'object',
        properties: {
          note_id: { type: 'string', description: 'ID or exact title of the note/list' },
          title: { type: 'string' },
          append_text: { type: 'string' },
          replace_text: { type: 'string' },
          add_items: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, checked: { type: 'boolean', default: false } }, required: ['text'] } },
          toggle_items: { type: 'array', items: { type: 'object', properties: { item_id: { type: 'string' }, text_match: { type: 'string' }, checked: { type: 'boolean' } }, required: ['checked'] } },
          pinned: { type: 'boolean' },
          color: { type: 'string' },
        },
        required: ['note_id'],
      },
    },
    {
      name: 'keep_delete_or_archive_note',
      description: 'Archive, unarchive, trash, or restore a Google Keep note or checklist.',
      inputSchema: {
        type: 'object',
        properties: {
          note_id: { type: 'string', description: 'ID or exact title of the note/list' },
          action: { type: 'string', enum: ['archive', 'unarchive', 'trash', 'restore'], default: 'archive' },
        },
        required: ['note_id'],
      },
    },
    {
      name: 'keep_sync_master_token',
      description: 'Check Home Assistant google_home integration for the latest Google Master Token, sync to .env and refresh authentication.',
      inputSchema: { type: 'object', properties: { force: { type: 'boolean', default: false } } },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'keep_sync_master_token') {
      const haTok = await fetchMasterTokenFromHA();
      const changed = Boolean(haTok && haTok !== cachedMasterToken);
      if (haTok) await persistMasterToken(haTok);
      cachedAuthToken = null;
      cachedAuthExpiryMs = 0;
      const newAuth = await getKeepOAuthToken(true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ ok: true, ha_token_found: Boolean(haTok), token_changed: changed, token_prefix: (haTok || cachedMasterToken || '').slice(0, 16) + '...', oauth_active: Boolean(newAuth), refreshed_at: new Date().toISOString() }, null, 2),
        }],
      };
    }

    if (name === 'keep_list_notes') {
      const { notes, rawLabels } = await fetchStructuredNotes();
      const limit = Math.min(Math.max(Number(args.limit || 50), 1), 200);
      const filtered = notes.filter((n) => {
        if (!args.include_trashed && n.trashed) return false;
        if (!args.include_archived && n.archived) return false;
        if (args.pinned_only && !n.pinned) return false;
        return true;
      });
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            account: KEEP_EMAIL,
            total_matching: filtered.length,
            available_labels: rawLabels.map((l) => ({ id: l.mainId, name: l.name })),
            notes: filtered.slice(0, limit).map(formatNoteOutput),
          }, null, 2),
        }],
      };
    }

    if (name === 'keep_search_notes') {
      const { notes } = await fetchStructuredNotes();
      const q = String(args.query || '').trim().toLowerCase();
      const labelFilter = String(args.label || '').trim().toLowerCase();
      const colorFilter = String(args.color || '').trim().toUpperCase();
      const typeFilter = String(args.type || '').trim().toUpperCase();
      const incArch = args.include_archived !== false;

      const matches = notes.filter((n) => {
        if (n.trashed) return false;
        if (!incArch && n.archived) return false;
        if (typeFilter && n.type !== typeFilter) return false;
        if (colorFilter && n.color !== colorFilter) return false;
        if (labelFilter && !n.labels.some((l) => l.toLowerCase().includes(labelFilter))) return false;
        if (q && !`${n.title}\n${n.text}\n${n.labels.join(' ')}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ query: args.query || null, count: matches.length, notes: matches.map(formatNoteOutput) }, null, 2) }],
      };
    }

    if (name === 'keep_create_note') {
      const state = await fetchStructuredNotes();
      const isChecklist = Array.isArray(args.checklist_items) && args.checklist_items.length > 0;
      const parentId = generateNodeId();
      const labelIds = [];
      const newLabels = [];

      for (const lblName of args.labels || []) {
        const clean = String(lblName).trim();
        if (!clean) continue;
        const existing = state.labelsByName[clean.toLowerCase()];
        if (existing) {
          labelIds.push({ labelId: existing.mainId, deleted: '1970-01-01T00:00:00.000Z' });
        } else {
          const newId = generateLabelId();
          const now = nowIsoMillis();
          newLabels.push({ mainId: newId, name: clean, timestamps: { kind: 'notes#timestamps', created: now, updated: now }, lastMerged: '1970-01-01T00:00:00.000Z' });
          labelIds.push({ labelId: newId, deleted: '1970-01-01T00:00:00.000Z' });
        }
      }

      const nodesToSync = [
        buildBaseNode({
          id: parentId,
          type: isChecklist ? 'LIST' : 'NOTE',
          parentId: 'root',
          title: args.title || '',
          text: '',
          pinned: Boolean(args.pinned),
          archived: Boolean(args.archived),
          color: args.color || 'DEFAULT',
          labelIds,
        }),
      ];

      if (isChecklist) {
        let sortBase = 9000000000;
        for (const item of args.checklist_items) {
          nodesToSync.push(buildBaseNode({ id: generateNodeId(), type: 'LIST_ITEM', parentId, text: String(item.text || ''), checked: Boolean(item.checked), sortValue: sortBase }));
          sortBase -= 10000;
        }
      } else {
        nodesToSync.push(buildBaseNode({ id: generateNodeId(), type: 'LIST_ITEM', parentId, text: String(args.text || ''), checked: false }));
      }

      await callKeepChanges(nodesToSync, state.toVersion, newLabels);
      const updated = await fetchStructuredNotes();
      const created = updated.notes.find((n) => n.id === parentId);
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, action: 'created', note: created ? formatNoteOutput(created) : { id: parentId, title: args.title } }, null, 2) }],
      };
    }

    if (name === 'keep_update_note') {
      const state = await fetchStructuredNotes();
      const targetId = String(args.note_id || '').trim();
      const target =
        state.notes.find((n) => n.id === targetId || n.serverId === targetId) ||
        state.notes.find((n) => n.title.toLowerCase() === targetId.toLowerCase());
      if (!target) throw new Error(`Note not found: ${targetId}`);

      const now = nowIsoMillis();
      const rawParent = { ...target.raw, timestamps: { ...(target.raw.timestamps || {}), updated: now, userEdited: now } };
      if (args.title !== undefined) rawParent.title = String(args.title);
      if (args.pinned !== undefined) rawParent.isPinned = Boolean(args.pinned);
      if (args.color !== undefined && VALID_COLORS.has(String(args.color).toUpperCase())) rawParent.color = String(args.color).toUpperCase();
      const nodesToSync = [rawParent];

      if (target.type === 'NOTE') {
        const firstChild = target.childrenRaw[0];
        if (args.replace_text !== undefined || args.append_text !== undefined) {
          const currentText = firstChild ? firstChild.text || '' : target.raw.text || '';
          const nextText = args.replace_text !== undefined ? String(args.replace_text) : currentText ? `${currentText}\n${args.append_text}` : String(args.append_text);
          if (firstChild) {
            nodesToSync.push({ ...firstChild, text: nextText, timestamps: { ...(firstChild.timestamps || {}), updated: now, userEdited: now } });
          } else {
            nodesToSync.push(buildBaseNode({ id: generateNodeId(), type: 'LIST_ITEM', parentId: target.id, parentServerId: target.serverId, text: nextText }));
          }
        }
      } else if (target.type === 'LIST') {
        if (Array.isArray(args.add_items)) {
          let minSort = target.items.reduce((acc, it) => Math.min(acc, Number(it.sortValue || 1000000000)), 1000000000);
          for (const item of args.add_items) {
            minSort -= 10000;
            nodesToSync.push(buildBaseNode({ id: generateNodeId(), type: 'LIST_ITEM', parentId: target.id, parentServerId: target.serverId, text: String(item.text || ''), checked: Boolean(item.checked), sortValue: minSort }));
          }
        }
        if (Array.isArray(args.toggle_items)) {
          for (const tog of args.toggle_items) {
            const match = target.items.find(
              (it) => (tog.item_id && it.id === tog.item_id) || (tog.text_match && it.text.toLowerCase().includes(String(tog.text_match).toLowerCase()))
            );
            if (match) {
              nodesToSync.push({ ...match.raw, checked: Boolean(tog.checked), timestamps: { ...(match.raw.timestamps || {}), updated: now, userEdited: now } });
            }
          }
        }
      }

      await callKeepChanges(nodesToSync, state.toVersion);
      const refreshed = await fetchStructuredNotes();
      const updatedNote = refreshed.notes.find((n) => n.id === target.id);
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, action: 'updated', note: updatedNote ? formatNoteOutput(updatedNote) : { id: target.id } }, null, 2) }],
      };
    }

    if (name === 'keep_delete_or_archive_note') {
      const state = await fetchStructuredNotes();
      const targetId = String(args.note_id || '').trim();
      const target =
        state.notes.find((n) => n.id === targetId || n.serverId === targetId) ||
        state.notes.find((n) => n.title.toLowerCase() === targetId.toLowerCase());
      if (!target) throw new Error(`Note not found: ${targetId}`);

      const act = String(args.action || 'archive').toLowerCase();
      const now = nowIsoMillis();
      const rawParent = { ...target.raw, timestamps: { ...(target.raw.timestamps || {}), updated: now, userEdited: now } };
      if (act === 'archive') rawParent.isArchived = true;
      else if (act === 'unarchive') rawParent.isArchived = false;
      else if (act === 'trash') rawParent.timestamps.trashed = now;
      else if (act === 'restore') {
        rawParent.timestamps.trashed = '1970-01-01T00:00:00.000Z';
        rawParent.isArchived = false;
      } else throw new Error(`Unsupported action: ${act}`);

      await callKeepChanges([rawParent], state.toVersion);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ ok: true, action: act, note_id: target.id, title: target.title, isArchived: rawParent.isArchived, trashed: rawParent.timestamps.trashed }, null, 2),
        }],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err.message }) }] };
  }
});

setInterval(async () => {
  try {
    const haTok = await fetchMasterTokenFromHA();
    if (haTok && haTok !== cachedMasterToken) {
      await persistMasterToken(haTok);
      cachedAuthToken = null;
      cachedAuthExpiryMs = 0;
      await getKeepOAuthToken(true);
    }
  } catch { /* ignore periodic sync error */ }
}, 6 * 3600 * 1000);

const transport = new StdioServerTransport();
await server.connect(transport);
