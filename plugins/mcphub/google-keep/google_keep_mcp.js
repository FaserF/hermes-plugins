import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  KEEP_EMAIL,
  fetchMasterTokenFromHA,
  getCachedMasterToken,
  getKeepOAuthToken,
  persistMasterToken,
  resetAuthTokenCache,
} from './keep_auth.js';
import {
  VALID_COLORS,
  buildBaseNode,
  callKeepChanges,
  fetchStructuredNotes,
  formatNoteOutput,
  generateLabelId,
  generateNodeId,
  nowIsoMillis,
} from './keep_client.js';
import { KEEP_TOOLS } from './keep_tools.js';

const server = new Server({ name: 'google-keep', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: KEEP_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'keep_sync_master_token') {
      const haTok = await fetchMasterTokenFromHA();
      const changed = Boolean(haTok && haTok !== getCachedMasterToken());
      if (haTok) await persistMasterToken(haTok);
      resetAuthTokenCache();
      const newAuth = await getKeepOAuthToken(true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            ha_token_found: Boolean(haTok),
            token_changed: changed,
            token_prefix: (haTok || getCachedMasterToken() || '').slice(0, 16) + '...',
            oauth_active: Boolean(newAuth),
            refreshed_at: new Date().toISOString(),
          }, null, 2),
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
    if (haTok && haTok !== getCachedMasterToken()) {
      await persistMasterToken(haTok);
      resetAuthTokenCache();
      await getKeepOAuthToken(true);
    }
  } catch { /* ignore periodic sync error */ }
}, 6 * 3600 * 1000);

const transport = new StdioServerTransport();
await server.connect(transport);
