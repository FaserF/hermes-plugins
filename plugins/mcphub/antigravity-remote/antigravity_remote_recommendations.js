import fs from 'node:fs';
import path from 'node:path';
import { loadJsonFile } from './antigravity_remote_client.js';

const RECOMMENDATIONS_FILE = process.env.AGY_RECOMMENDATIONS_FILE || '/app/data/antigravity_recommendations.json';
const REPOS_INDEX_FILE = process.env.AGY_REPOS_INDEX_FILE || '/app/data/openhands/faserf_active_repos.json';

function loadActiveFaserfRepos(monthsActive = 6) {
  const candidates = [
    REPOS_INDEX_FILE,
    '/opt/data/openhands/faserf_active_repos.json',
    path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'openhands/faserf_active_repos.json'),
  ];
  let repos = [];
  for (const cand of candidates) {
    try {
      if (cand && fs.existsSync(cand)) {
        const parsed = JSON.parse(fs.readFileSync(cand, 'utf8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          repos = parsed;
          break;
        }
      }
    } catch {
      // ignore
    }
  }
  if (repos.length === 0) {
    repos = [
      { name: 'Jarvis', full_name: 'FaserF/Jarvis', language: 'Python', pushed_at: new Date().toISOString() },
      { name: 'ShieldDNS', full_name: 'FaserF/ShieldDNS', language: 'Go', pushed_at: new Date().toISOString() },
      { name: 'hassio-addons', full_name: 'FaserF/hassio-addons', language: 'JavaScript', pushed_at: new Date().toISOString() },
      { name: 'ha-openwrt', full_name: 'FaserF/ha-openwrt', language: 'Python', pushed_at: new Date().toISOString() },
    ];
  }
  if (monthsActive > 0) {
    const cutoffMs = Date.now() - monthsActive * 30 * 24 * 3600 * 1000;
    const filtered = repos.filter((r) => {
      if (!r.pushed_at) return true;
      const t = Date.parse(r.pushed_at);
      return Number.isNaN(t) || t >= cutoffMs;
    });
    if (filtered.length > 0) return filtered;
  }
  return repos;
}

function synthesizeRepoRecommendation(r, idx) {
  const fullName = r.full_name || `FaserF/${r.name || 'Jarvis'}`;
  const name = r.name || fullName.split('/').pop();
  const lang = r.language || 'Python';
  const pushedAt = r.pushed_at || new Date().toISOString();
  if (name === 'Jarvis') {
    return {
      id: `rec-agy-${String(idx).padStart(3, '0')}-jarvis`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'architecture',
      priority: 'high',
      title: 'Enforce strict <600 line modularization & E2E coverage across Jarvis',
      prompt: 'Inspect app/ and personal/hermes/scripts/ for files exceeding 500 lines and refactor helper functions into dedicated submodules with unit tests.',
      source: 'antigravity-remote + openhands-miner',
    };
  }
  if (name.startsWith('ha-') || name === 'dwd-illuminance') {
    return {
      id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'ha-integration',
      priority: 'medium',
      title: `Harden DataUpdateCoordinator error recovery & Silver/Platinum quality scale in ${name}`,
      prompt: `Audit custom_components in ${fullName} for ConfigEntryNotReady handling, async timeout guards, and pytest-homeassistant-custom-component test coverage.`,
      source: 'antigravity-remote + openhands-miner',
    };
  }
  if (name.toLowerCase().includes('jellyfin') || name.toLowerCase().includes('gamevault')) {
    return {
      id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'media-plugin',
      priority: 'medium',
      title: `Upgrade API resilience, caching & CI release workflow in ${name}`,
      prompt: `Review ${fullName} (${lang}) for upstream API error handling, caching efficiency, and automated GitHub Actions build/test verification.`,
      source: 'antigravity-remote + openhands-miner',
    };
  }
  return {
    id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
    repo: fullName,
    language: lang,
    pushedAt,
    category: 'quality-and-ci',
    priority: 'medium',
    title: `Proactive dependency, security & test suite audit for ${name} (${lang})`,
    prompt: `Analyze ${fullName} (${lang}) for unhandled edge cases, linter warnings, outdated dependencies, and missing unit tests, and open a clean PR.`,
    source: 'antigravity-remote + openhands-miner',
  };
}

export function getDefaultRecommendations(repoFilter, monthsActive = 6, limit = 100) {
  const saved = loadJsonFile(RECOMMENDATIONS_FILE, { recommendations: [] });
  const savedList = Array.isArray(saved.recommendations) ? saved.recommendations : [];
  const activeRepos = loadActiveFaserfRepos(monthsActive);
  const byRepo = new Set(savedList.map((r) => String(r.repo || '').toLowerCase()));
  let list = [...savedList];
  activeRepos.forEach((r, i) => {
    const fn = String(r.full_name || `FaserF/${r.name || ''}`).toLowerCase();
    if (!byRepo.has(fn)) {
      list.push(synthesizeRepoRecommendation(r, i + 1));
    }
  });
  if (repoFilter) {
    const clean = String(repoFilter).toLowerCase();
    list = list.filter((r) => String(r.repo || '').toLowerCase().includes(clean));
  }
  return list.slice(0, Math.max(1, Number(limit || 100)));
}

export const TOOLS = [
  {
    name: 'agy_remote_list_accounts',
    description: 'List all configured Google Antigravity Remote cloud accounts (OmniRoute agy pool) and their daily/5h/weekly quota.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agy_remote_get_quota',
    description: 'Get aggregated quota and session usage across the 11 Google Antigravity Remote accounts (https://antigravity.google.com/remote).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agy_remote_list_sessions',
    description: 'List active and recent Google Antigravity Remote cloud coding sessions (https://antigravity.google.com/remote).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max sessions to return (default 25)', default: 25 },
        pageSize: { type: 'number', description: 'Alias for limit', default: 25 },
        status: { type: 'string', description: 'Optional status filter (RUNNING, COMPLETED, FAILED)' },
      },
    },
  },
  {
    name: 'agy_remote_get_session',
    description: 'Get details, status, diff, and output of a specific Antigravity Remote session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session/conversation ID' },
        sessionId: { type: 'string', description: 'Alias for session_id' },
      },
    },
  },
  {
    name: 'agy_remote_create_session',
    description: 'Create and dispatch a new autonomous cloud coding session on Google Antigravity Remote (https://antigravity.google.com/remote).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed task instructions for the Antigravity Remote agent' },
        repo: { type: 'string', description: 'Target GitHub repository (e.g. FaserF/Jarvis)' },
        githubRepo: { type: 'string', description: 'Alias for repo (e.g. FaserF/Jarvis)' },
        title: { type: 'string', description: 'Short session title' },
        branch: { type: 'string', description: 'Target branch (default: main)' },
        account: { type: 'string', description: 'Optional preferred Google account email' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'agy_remote_send_message',
    description: 'Send a follow-up prompt or steering instruction to an existing Antigravity Remote cloud session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session ID' },
        sessionId: { type: 'string', description: 'Alias for session_id' },
        message: { type: 'string', description: 'Follow-up instruction or feedback' },
      },
      required: ['message'],
    },
  },
  {
    name: 'agy_remote_get_diff',
    description: 'Retrieve the git turn/code action diff produced by an Antigravity Remote session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session ID' },
      },
      required: ['session_id'],
    },
  },
  {
    name: 'agy_remote_get_recommendations',
    description: 'Get proactive repository improvement, bugfix, and feature recommendations (1:1 replacement for Jules Recommendations powered by Antigravity + OpenHands).',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Optional GitHub repo filter (omit to get recommendations across all active FaserF repositories)' },
        months_active: { type: 'number', description: 'Include FaserF repos with push activity in the last N months (default: 6)', default: 6 },
        limit: { type: 'number', description: 'Max recommendations to return across active repos (default: 100)', default: 100 },
        auto_dispatch: { type: 'boolean', description: 'Automatically dispatch the top recommendation as an Antigravity Remote session', default: false },
      },
    },
  },
];
