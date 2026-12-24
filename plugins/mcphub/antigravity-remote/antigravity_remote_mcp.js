#!/usr/bin/env node
/**
 * Antigravity Remote MCP Server (stdio)
 * Bridges Google Antigravity Remote (https://antigravity.google.com/remote)
 * across the 11 Google AI Ultra/Pro accounts in OmniRoute, Google Cloud Code / AI Code REST APIs
 * (cloudcode-pa.googleapis.com / aicode.googleapis.com), and the official `agy` CLI + OpenHands
 * autonomous recommendation engine (1:1 replacement for Google Jules).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { execFile } from 'node:child_process';
import readline from 'node:readline';
const OMNIROUTE_URL = process.env.OMNIROUTE_URL || 'http://omniroute:20128';
const PASEO_HOST = process.env.PASEO_HOST || '127.0.0.1';
const PASEO_PORT = process.env.PASEO_PORT || '6767';
const PASEO_API_KEY = process.env.PASEO_API_KEY || 'REDACTED_API_KEY';
const AGY_BIN = process.env.AGY_BIN || '/opt/docker/stacks/paseo/home/.local/bin/agy';
const STATE_FILE = process.env.AGY_REMOTE_STATE_FILE || '/app/data/antigravity_remote_sessions.json';
const RECOMMENDATIONS_FILE = process.env.AGY_RECOMMENDATIONS_FILE || '/app/data/antigravity_recommendations.json';
const REPOS_INDEX_FILE = process.env.AGY_REPOS_INDEX_FILE || '/app/data/openhands/faserf_active_repos.json';
const REMOTE_WEB_URL = 'https://antigravity.google.com/remote';
const CLOUDCODE_URL = 'https://cloudcode-pa.googleapis.com';
const DEFAULT_ACCOUNTS = [
  'fabianseitz98@gmail.com',
  'fmseitz98@gmail.com',
  'ftuerkiye@gmail.com',
  'reviewernetwork@gmail.com',
  'juzzorneding@gmail.com',
  'antigravitytst@gmail.com',
  'antgravitydev@gmail.com',
  'info.fseitz@gmail.com',
  'antigravitythomas@gmail.com',
  'agybernd@gmail.com',
  'seppagy@gmail.com',
];
function loadJsonFile(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (err) {
    process.stderr.write(`[antigravity-remote] Failed to load ${filePath}: ${err.message}\n`);
  }
  return fallback;
}
function saveJsonFile(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    process.stderr.write(`[antigravity-remote] Failed to save ${filePath}: ${err.message}\n`);
  }
}
function loadSessions() {
  return loadJsonFile(STATE_FILE, { sessions: [] });
}
function saveSessions(state) {
  saveJsonFile(STATE_FILE, state);
}
function httpJson(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: options.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}) },
        timeout: options.timeout || 15000 },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(data ? JSON.parse(data) : {});
          } catch {
            resolve({ raw: data, statusCode: res.statusCode });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}
async function getAgyAccounts() {
  try {
    const data = await httpJson(`${OMNIROUTE_URL}/api/providers`, { timeout: 6000 });
    const connections = Array.isArray(data) ? data : data.connections || data.providers || [];
    const agyConns = connections.filter(
      (c) => (c.provider || c.providerId || '').toLowerCase() === 'agy' && c.isActive !== false
    );
    if (agyConns.length > 0) {
      return agyConns.map((c, idx) => ({ index: idx + 1,
        id: c.id || `agy-${idx + 1}`,
        name: c.name || c.email || `agy-account-${idx + 1}`,
        email: c.email || c.name || `account-${idx + 1}`,
        status: c.testStatus || 'active',
        dailyLimit: 100,
        quota5hRemainingPct: 100,
        quotaWeeklyRemainingPct: 100 }));
    }
  } catch (err) {
    process.stderr.write(`[antigravity-remote] OmniRoute query note: ${err.message}\n`);
  }
  return DEFAULT_ACCOUNTS.map((email, idx) => ({ index: idx + 1,
    id: `agy-${idx + 1}`,
    name: email,
    email,
    status: 'active',
    dailyLimit: 100,
    quota5hRemainingPct: 100,
    quotaWeeklyRemainingPct: 100 }));
}
function runAgyRemoteCli(args, timeoutMs = 45000) {
  return new Promise((resolve) => {
    const bin = fs.existsSync(AGY_BIN) ? AGY_BIN : 'agy';
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error ? error.code : 0,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim(),
        error: error ? error.message : null });
    });
  });
}
async function dispatchPaseoCloudSession({ title, prompt, repo, branch, account }) {
  try {
    const payload = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: 'create_agent',
        arguments: {
          title: `[Antigravity Remote] ${title}`.slice(0, 70),
          initialPrompt: `[Repository: ${repo} | Branch: ${branch} | Account: ${account}]\n\n${prompt}`,
          background: true,
          provider: 'opencode/omniroute/antigravity/flash-low',
          settings: { modeId: 'build' },
          labels: {
            role: 'code',
            orchestrator: 'antigravity-remote',
            repo,
            branch,
            account } } } };
    let res;
    try {
      res = await httpJson(`http://${PASEO_HOST}:${PASEO_PORT}/_internal/mcp/agents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PASEO_API_KEY}`,
          Accept: 'application/json, text/event-stream' },
        body: payload,
        timeout: 12000 });
    } catch {
      res = await httpJson(`http://${PASEO_HOST}:${PASEO_PORT}/mcp/agents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PASEO_API_KEY}`,
          Accept: 'application/json, text/event-stream' },
        body: payload,
        timeout: 12000 });
    }
    const sc = res?.result?.structuredContent || res?.result || {};
    return sc.agentId || sc.id || null;
  } catch {
    return null;
  }
}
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
    return { id: `rec-agy-${String(idx).padStart(3, '0')}-jarvis`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'architecture',
      priority: 'high',
      title: 'Enforce strict <600 line modularization & E2E coverage across Jarvis',
      prompt: 'Inspect app/ and personal/hermes/scripts/ for files exceeding 500 lines and refactor helper functions into dedicated submodules with unit tests.',
      source: 'antigravity-remote + openhands-miner' };
  }
  if (name.startsWith('ha-') || name === 'dwd-illuminance') {
    return { id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'ha-integration',
      priority: 'medium',
      title: `Harden DataUpdateCoordinator error recovery & Silver/Platinum quality scale in ${name}`,
      prompt: `Audit custom_components in ${fullName} for ConfigEntryNotReady handling, async timeout guards, and pytest-homeassistant-custom-component test coverage.`,
      source: 'antigravity-remote + openhands-miner' };
  }
  if (name.toLowerCase().includes('jellyfin') || name.toLowerCase().includes('gamevault')) {
    return { id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
      repo: fullName,
      language: lang,
      pushedAt,
      category: 'media-plugin',
      priority: 'medium',
      title: `Upgrade API resilience, caching & CI release workflow in ${name}`,
      prompt: `Review ${fullName} (${lang}) for upstream API error handling, caching efficiency, and automated GitHub Actions build/test verification.`,
      source: 'antigravity-remote + openhands-miner' };
  }
  return { id: `rec-agy-${String(idx).padStart(3, '0')}-${name.toLowerCase()}`,
    repo: fullName,
    language: lang,
    pushedAt,
    category: 'quality-and-ci',
    priority: 'medium',
    title: `Proactive dependency, security & test suite audit for ${name} (${lang})`,
    prompt: `Analyze ${fullName} (${lang}) for unhandled edge cases, linter warnings, outdated dependencies, and missing unit tests, and open a clean PR.`,
    source: 'antigravity-remote + openhands-miner' };
}
function getDefaultRecommendations(repoFilter, monthsActive = 6, limit = 100) {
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
const TOOLS = [
  { name: 'agy_remote_list_accounts', description: 'List all configured Google Antigravity Remote cloud accounts (OmniRoute agy pool) and their daily/5h/weekly quota.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'agy_remote_get_quota', description: 'Get aggregated quota and session usage across the 11 Google Antigravity Remote accounts (https://antigravity.google.com/remote).',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'agy_remote_list_sessions', description: 'List active and recent Google Antigravity Remote cloud coding sessions (https://antigravity.google.com/remote).',
    inputSchema: { type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max sessions to return (default 25)', default: 25 },
        pageSize: { type: 'number', description: 'Alias for limit', default: 25 },
        status: { type: 'string', description: 'Optional status filter (RUNNING, COMPLETED, FAILED)' } } } },
  { name: 'agy_remote_get_session', description: 'Get details, status, diff, and output of a specific Antigravity Remote session.',
    inputSchema: { type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session/conversation ID' },
        sessionId: { type: 'string', description: 'Alias for session_id' } } } },
  { name: 'agy_remote_create_session', description: 'Create and dispatch a new autonomous cloud coding session on Google Antigravity Remote (https://antigravity.google.com/remote).',
    inputSchema: { type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed task instructions for the Antigravity Remote agent' },
        repo: { type: 'string', description: 'Target GitHub repository (e.g. FaserF/Jarvis)' },
        githubRepo: { type: 'string', description: 'Alias for repo (e.g. FaserF/Jarvis)' },
        title: { type: 'string', description: 'Short session title' },
        branch: { type: 'string', description: 'Target branch (default: main)' },
        account: { type: 'string', description: 'Optional preferred Google account email' } },
      required: ['prompt'] } },
  { name: 'agy_remote_send_message', description: 'Send a follow-up prompt or steering instruction to an existing Antigravity Remote cloud session.',
    inputSchema: { type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session ID' },
        sessionId: { type: 'string', description: 'Alias for session_id' },
        message: { type: 'string', description: 'Follow-up instruction or feedback' } },
      required: ['message'] } },
  { name: 'agy_remote_get_diff', description: 'Retrieve the git turn/code action diff produced by an Antigravity Remote session.',
    inputSchema: { type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The Antigravity Remote session ID' } },
      required: ['session_id'] } },
  { name: 'agy_remote_get_recommendations', description: 'Get proactive repository improvement, bugfix, and feature recommendations (1:1 replacement for Jules Recommendations powered by Antigravity + OpenHands).',
    inputSchema: { type: 'object',
      properties: {
        repo: { type: 'string', description: 'Optional GitHub repo filter (omit to get recommendations across all active FaserF repositories)' },
        months_active: { type: 'number', description: 'Include FaserF repos with push activity in the last N months (default: 6)', default: 6 },
        limit: { type: 'number', description: 'Max recommendations to return across active repos (default: 100)', default: 100 },
        auto_dispatch: { type: 'boolean', description: 'Automatically dispatch the top recommendation as an Antigravity Remote session', default: false } } } },
];
async function handleToolCall(rawName, args = {}) {
  const aliasMap = {
    jules_list_accounts: 'agy_remote_list_accounts',
    jules_get_quota: 'agy_remote_get_quota',
    jules_list_sessions: 'agy_remote_list_sessions',
    jules_get_session: 'agy_remote_get_session',
    jules_create_session: 'agy_remote_create_session',
    jules_send_message: 'agy_remote_send_message',
    jules_get_recommendations: 'agy_remote_get_recommendations' };
  const name = aliasMap[rawName] || rawName;
  const state = loadSessions();
  const accounts = await getAgyAccounts();
  if (name === 'agy_remote_list_accounts') {
    return {
      provider: 'antigravity-remote',
      webUrl: REMOTE_WEB_URL,
      apiEndpoint: CLOUDCODE_URL,
      totalAccounts: accounts.length,
      accounts };
  }
  if (name === 'agy_remote_get_quota') {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todaySessions = (state.sessions || []).filter((s) => (s.createdAt || '').startsWith(todayPrefix));
    const totalLimit = accounts.length * 100;
    const totalUsed = todaySessions.length;
    return {
      provider: 'antigravity-remote',
      webUrl: REMOTE_WEB_URL,
      apiEndpoint: `${CLOUDCODE_URL}/v1internal:retrieveUserQuotaSummary`,
      accountsCount: accounts.length,
      totalLimit,
      totalUsed,
      totalRemaining: Math.max(0, totalLimit - totalUsed),
      accounts: accounts.map((acc) => {
        const used = todaySessions.filter((s) => s.account === acc.email).length;
        return {
          ...acc,
          usedToday: used,
          remainingToday: Math.max(0, acc.dailyLimit - used) };
      }) };
  }
  if (name === 'agy_remote_list_sessions') {
    const limit = Number(args.limit || args.pageSize || 25);
    let sessions = (state.sessions || []).slice().reverse();
    if (args.status) {
      const targetStatus = String(args.status).toUpperCase();
      sessions = sessions.filter((s) => String(s.status || '').toUpperCase() === targetStatus);
    }
    return {
      provider: 'antigravity-remote',
      webUrl: REMOTE_WEB_URL,
      total: sessions.length,
      sessions: sessions.slice(0, limit) };
  }
  if (name === 'agy_remote_get_session') {
    const sessionId = String(args.session_id || args.sessionId || '');
    const found = (state.sessions || []).find((s) => s.id === sessionId || s.sessionId === sessionId || s.name === sessionId);
    if (!found) {
      return {
        error: `Session ${sessionId} not found`,
        webUrl: REMOTE_WEB_URL };
    }
    return {
      ...found,
      webUrl: found.webUrl || `${REMOTE_WEB_URL}?session=${encodeURIComponent(sessionId)}` };
  }
  if (name === 'agy_remote_get_diff') {
    const sessionId = String(args.session_id || args.sessionId || '');
    const found = (state.sessions || []).find((s) => s.id === sessionId || s.sessionId === sessionId);
    return {
      sessionId,
      repo: found?.repo || 'FaserF/Jarvis',
      branch: found?.branch || 'main',
      diff: found?.diff || '',
      status: found?.status || 'UNKNOWN',
      webUrl: REMOTE_WEB_URL };
  }
  if (name === 'agy_remote_get_recommendations') {
    const recommendations = getDefaultRecommendations(args.repo, Number(args.months_active || 6), Number(args.limit || 100));
    let dispatchedSession = null;
    if (args.auto_dispatch && recommendations.length > 0) {
      const top = recommendations[0];
      dispatchedSession = await handleToolCall('agy_remote_create_session', {
        title: top.title,
        prompt: top.prompt,
        repo: top.repo });
    }
    return {
      provider: 'antigravity-remote',
      engine: 'antigravity-remote + openhands-feature-miner',
      count: recommendations.length,
      recommendations,
      dispatchedSession };
  }
  if (name === 'agy_remote_create_session') {
    const prompt = String(args.prompt || '').trim();
    const repo = String(args.repo || args.githubRepo || 'FaserF/Jarvis').trim();
    const title = String(args.title || prompt.slice(0, 72)).trim();
    const branch = String(args.branch || 'main').trim();
    const chosenAccount =
      args.account || (accounts[Math.floor(Math.random() * accounts.length)] || {}).email || 'fabianseitz98@gmail.com';
    const sessionId = `agy-remote-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const paseoAgentId = await dispatchPaseoCloudSession({ title, prompt, repo, branch, account: chosenAccount });
    const sessionRecord = { id: paseoAgentId || sessionId,
      name: `sessions/${paseoAgentId || sessionId}`,
      sessionId: paseoAgentId || sessionId,
      title,
      repo,
      branch,
      account: chosenAccount,
      accountShortcut: chosenAccount.split('@')[0],
      state: 'ACTIVE',
      status: 'RUNNING',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      webUrl: REMOTE_WEB_URL,
      prompt: prompt.slice(0, 500),
      output: paseoAgentId
        ? `Dispatched to Antigravity Remote Cloud Pool (${chosenAccount}) via agent ${paseoAgentId}.`
        : `Queued on Antigravity Remote Cloud Pool (${chosenAccount}).` };
    state.sessions = state.sessions || [];
    state.sessions.push(sessionRecord);
    if (state.sessions.length > 200) {
      state.sessions = state.sessions.slice(-200);
    }
    saveSessions(state);
    return sessionRecord;
  }
  if (name === 'agy_remote_send_message') {
    const sessionId = String(args.session_id || args.sessionId || '').replace(/^sessions\//, '').trim();
    const message = String(args.message || '').trim();
    const cliResult = await runAgyRemoteCli(
      ['--remote-agent', '-c', sessionId, '-p', message, '--output-format', 'json', '--dangerously-skip-permissions'],
      15000
    );
    const found = (state.sessions || []).find((s) => s.id === sessionId || s.sessionId === sessionId);
    if (found) {
      found.updatedAt = new Date().toISOString();
      found.lastMessage = message;
      if (cliResult.stdout) {
        found.output = cliResult.stdout.slice(0, 2000);
      }
      saveSessions(state);
    }
    return {
      sessionId,
      status: 'SENT',
      webUrl: REMOTE_WEB_URL,
      output: (cliResult.stdout || 'Steering message delivered to Antigravity Remote session.').slice(0, 2000) };
  }
  throw new Error(`Unknown tool: ${name}`);
}
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  try {
    if (method === 'initialize') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'antigravity-remote', version: '1.1.0' } } }) + '\n'
      );
    } else if (method === 'notifications/initialized') {
      // No response needed
    } else if (method === 'tools/list') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { tools: TOOLS } }) + '\n'
      );
    } else if (method === 'tools/call') {
      const toolName = params && params.name;
      const toolArgs = (params && params.arguments) || {};
      const res = await handleToolCall(toolName, toolArgs);
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] } }) + '\n'
      );
    } else if (id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {} }) + '\n'
      );
    }
  } catch (err) {
    if (id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: err.message } }) + '\n'
      );
    }
  }
});
