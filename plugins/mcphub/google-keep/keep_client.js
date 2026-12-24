import crypto from 'node:crypto';
import { getKeepOAuthToken } from './keep_auth.js';

const KEEP_API_URL = 'https://www.googleapis.com/notes/v1/changes';
export const VALID_COLORS = new Set([
  'DEFAULT', 'RED', 'ORANGE', 'YELLOW', 'GREEN', 'TEAL', 'BLUE', 'CERULEAN', 'PURPLE', 'PINK', 'BROWN', 'GRAY',
]);

const sessionId = `s--${Date.now()}--${Math.floor(1000000000 + Math.random() * 9000000000)}`;

export const nowIsoMillis = () => new Date().toISOString();
export const generateNodeId = () => `${Date.now().toString(16)}.${crypto.randomBytes(8).toString('hex')}`;
export const generateLabelId = () => `tag.${crypto.randomBytes(6).toString('hex')}.${Date.now().toString(16)}`;
const isTimestampActive = (tsStr) => Boolean(tsStr && !tsStr.startsWith('1970-01-01'));

export async function callKeepChanges(nodes = [], targetVersion = undefined, labels = undefined) {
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

export async function fetchStructuredNotes() {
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

export function formatNoteOutput(n) {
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

export function buildBaseNode({ id, type, parentId, serverId, parentServerId, title, text, checked, pinned, archived, color, sortValue, labelIds, timestamps, baseVersion }) {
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
