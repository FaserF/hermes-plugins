export const KEEP_TOOLS = [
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
];
