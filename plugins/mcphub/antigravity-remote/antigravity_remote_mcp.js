#!/usr/bin/env node
/**
 * Antigravity Remote MCP Server (stdio)
 * Bridges Google Antigravity Remote (https://antigravity.google.com/remote)
 * across the 11 Google AI Ultra/Pro accounts in OmniRoute, Google Cloud Code / AI Code REST APIs
 * (cloudcode-pa.googleapis.com / aicode.googleapis.com), and the official `agy` CLI + OpenHands
 * autonomous recommendation engine (1:1 replacement for Google Jules).
 */
import readline from 'node:readline';
import {
  CLOUDCODE_URL,
  REMOTE_WEB_URL,
  dispatchPaseoCloudSession,
  getAgyAccounts,
  loadSessions,
  runAgyRemoteCli,
  saveSessions,
} from './antigravity_remote_client.js';
import { TOOLS, getDefaultRecommendations } from './antigravity_remote_recommendations.js';

async function handleToolCall(rawName, args = {}) {
  const aliasMap = {
    jules_list_accounts: 'agy_remote_list_accounts',
    jules_get_quota: 'agy_remote_get_quota',
    jules_list_sessions: 'agy_remote_list_sessions',
    jules_get_session: 'agy_remote_get_session',
    jules_create_session: 'agy_remote_create_session',
    jules_send_message: 'agy_remote_send_message',
    jules_get_recommendations: 'agy_remote_get_recommendations',
  };
  const name = aliasMap[rawName] || rawName;
  const state = loadSessions();
  const accounts = await getAgyAccounts();
  if (name === 'agy_remote_list_accounts') {
    return {
      provider: 'antigravity-remote',
      webUrl: REMOTE_WEB_URL,
      apiEndpoint: CLOUDCODE_URL,
      totalAccounts: accounts.length,
      accounts,
    };
  }
  if (name === 'agy_remote_get_quota') {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todaySessions = (state.sessions || []).filter((s) => (s.createdAt || '').startsWith(todayPrefix));
    const totalLimit = accounts.reduce((sum, a) => sum + Number(a.dailyLimit || 100), 0);
    const totalUsed = todaySessions.length;
    const liveSources = [...new Set(accounts.map((a) => a.source).filter(Boolean))];
    return {
      provider: 'antigravity-remote',
      webUrl: REMOTE_WEB_URL,
      apiEndpoint: `${CLOUDCODE_URL}/v1internal:retrieveUserQuotaSummary`,
      sources: liveSources,
      accountsCount: accounts.length,
      totalLimit,
      totalUsed,
      totalRemaining: Math.max(0, totalLimit - totalUsed),
      accounts: accounts.map((acc) => {
        const used = todaySessions.filter((s) => s.account === acc.email).length;
        return {
          ...acc,
          usedToday: used,
          remainingToday: Math.max(0, Number(acc.dailyLimit || 100) - used),
        };
      }),
    };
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
      sessions: sessions.slice(0, limit),
    };
  }
  if (name === 'agy_remote_get_session') {
    const sessionId = String(args.session_id || args.sessionId || '');
    const found = (state.sessions || []).find((s) => s.id === sessionId || s.sessionId === sessionId || s.name === sessionId);
    if (!found) {
      return {
        error: `Session ${sessionId} not found`,
        webUrl: REMOTE_WEB_URL,
      };
    }
    return {
      ...found,
      webUrl: found.webUrl || `${REMOTE_WEB_URL}?session=${encodeURIComponent(sessionId)}`,
    };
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
      webUrl: REMOTE_WEB_URL,
    };
  }
  if (name === 'agy_remote_get_recommendations') {
    const recommendations = getDefaultRecommendations(args.repo, Number(args.months_active || 6), Number(args.limit || 100));
    let dispatchedSession = null;
    if (args.auto_dispatch && recommendations.length > 0) {
      const top = recommendations[0];
      dispatchedSession = await handleToolCall('agy_remote_create_session', {
        title: top.title,
        prompt: top.prompt,
        repo: top.repo,
      });
    }
    return {
      provider: 'antigravity-remote',
      engine: 'antigravity-remote + openhands-feature-miner',
      count: recommendations.length,
      recommendations,
      dispatchedSession,
    };
  }
  if (name === 'agy_remote_create_session') {
    const prompt = String(args.prompt || '').trim();
    const repo = String(args.repo || args.githubRepo || 'FaserF/Jarvis').trim();
    const title = String(args.title || prompt.slice(0, 72)).trim();
    const branch = String(args.branch || 'main').trim();
    const chosenAccount =
      args.account || (accounts[Math.floor(Math.random() * accounts.length)] || {}).email || 'auto';
    const sessionId = `agy-remote-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const paseoAgentId = await dispatchPaseoCloudSession({ title, prompt, repo, branch, account: chosenAccount });
    const sessionRecord = {
      id: paseoAgentId || sessionId,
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
        : `Queued on Antigravity Remote Cloud Pool (${chosenAccount}).`,
    };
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
      output: (cliResult.stdout || 'Steering message delivered to Antigravity Remote session.').slice(0, 2000),
    };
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
            serverInfo: { name: 'antigravity-remote', version: '1.1.0' },
          },
        }) + '\n'
      );
    } else if (method === 'notifications/initialized') {
      // No response needed
    } else if (method === 'tools/list') {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { tools: TOOLS },
        }) + '\n'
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
            content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          },
        }) + '\n'
      );
    } else if (id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {},
        }) + '\n'
      );
    }
  } catch (err) {
    if (id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: err.message },
        }) + '\n'
      );
    }
  }
});
