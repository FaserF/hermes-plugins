/**
 * compute-workers MCP — Unified multi-node subagent launcher, host SSH & system monitor
 * Version: 3.2.0
 *
 * Consolidates `compute-workers`, `dell-worker`, `notebook-worker` (`lenovo`), and `ha-paseo` into a single canonical MCP server.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  NODES, ALL_NODE_KEYS, DEFAULT_NODE, normalizeNodeKey, sshExec,
  ensureDellOnline, callJulesMcp, callPaseo, probeNodeLoad, taskSizeAdvice, controlOnDemandStack,
} from './shared/compute_nodes.js';
import { fleetAgyExec } from './shared/fleet_agy.js';
import { COMPUTE_WORKER_TOOLS, SPAWN_NODE_ENUM } from './compute_workers_tools.js';
import { handleDellHostTool } from './compute_workers_dell.js';

const server = new Server(
  { name: 'compute-workers', version: '3.2.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: COMPUTE_WORKER_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    if (name === 'worker_status') {
      const target = args.target || 'all';
      const keys   = target === 'all' ? ALL_NODE_KEYS : [normalizeNodeKey(target)];
      const loads  = await Promise.all(keys.map(probeNodeLoad));
      const sections = loads.map((l) => {
        const advice = taskSizeAdvice(l.loadLevel, l.node);
        const lines  = [
          `### ${l.label} (\`${l.node}\`)`,
          `- **Power:** ${l.power} | **Paseo/Cloud:** ${l.paseoReachable ? '✅ reachable' : '❌ unreachable'}`,
          `- **Load level:** \`${l.loadLevel}\` — ${l.loadSummary}`,
          `- **Task-size advice:** ${advice}`,
        ];
        if (l.loadAvg) lines.push(`- **Load avg:** 1m \`${l.loadAvg['1m']}\` 5m \`${l.loadAvg['5m']}\` 15m \`${l.loadAvg['15m']}\``);
        if (l.memUsedPct != null) lines.push(`- **Mem used:** ${l.memUsedPct}% | **Disk used:** ${l.diskUsedPct}%`);
        lines.push(`- *${l.notes}*`);
        return lines.join('\n');
      });
      return { content: [{ type: 'text', text: `## Compute Worker Status\n\n${sections.join('\n\n')}` }] };
    }

    if (name === 'worker_spawn_agent') {
      const target   = normalizeNodeKey(args.target || DEFAULT_NODE);
      const node     = NODES[target];
      if (!node) throw new Error(`Unknown node: "${target}". Valid: ${SPAWN_NODE_ENUM.join(', ')}.`);
      if (target === 'jules') {
        return {
          content: [{
            type: 'text',
            text: `## ⚠️ Google Jules Sunset Notice (Effective Nov 11, 2026)\n` +
                  `Google Jules has been decommissioned. Please dispatch this task to **Dell Precision Worker** (\`target="dell"\`) or **Oracle VM** (\`target="oracle"\`).`
          }]
        };
      }
      const taskSize = args.task_size || 'medium';
      const inhibMin = Number(args.inhibit_shutdown_minutes || 90);
      let loadWarning = null;

      if (!args.skip_load_check) {
        const loadInfo = await probeNodeLoad(target);
        let blocked = false;
        if (loadInfo.loadLevel === 'UNREACHABLE' || loadInfo.loadLevel === 'OFFLINE_APPROVAL_REQUIRED') {
          blocked = true;
        } else if (loadInfo.loadLevel === 'HIGH') {
          if (taskSize === 'large') blocked = true;
          else loadWarning = `⚠️ HIGH LOAD on ${node.label}. Task proceeding.`;
        } else if (loadInfo.loadLevel === 'MEDIUM' && taskSize === 'large') {
          loadWarning = `🟡 MEDIUM LOAD on ${node.label}. Large task proceeding.`;
        }
        if (blocked) {
          const altNode = target === 'oracle' ? 'dell' : (target === 'gaming' ? 'dell' : 'dell');
          return {
            isError: true,
            content: [{
              type: 'text',
              text: `## ❌ Spawn Blocked — ${node.label}\nReason: ${loadInfo.loadLevel} (${loadInfo.loadSummary}). Switch to \`target="${altNode}"\` or \`target="jules"\`.`,
            }],
          };
        }
      }

      let wakeInfo = null;
      if (target === 'dell') wakeInfo = await ensureDellOnline(90, inhibMin);
      if (target === 'lenovo' && inhibMin > 0) {
        await callPaseo('lenovo', 'inhibit_shutdown', { minutes: inhibMin }, 8000).catch(() => {});
      }

      let workspace = args.workspace || node.defaultWorkspace;
      if (!workspace.startsWith('wks_') && target !== 'lenovo' && target !== 'gaming') {
        try {
          const wRes = await callPaseo(target, 'list_workspaces', {}, 10000);
          const wText = wRes?.content?.[0]?.text || '';
          const jIdx = wText.indexOf('{');
          if (jIdx !== -1) {
            const wList = JSON.parse(wText.slice(jIdx)).workspaces || [];
            const match = wList.find(w => w.cwd.toLowerCase() === workspace.toLowerCase() || w.title?.toLowerCase() === workspace.toLowerCase())
                       || wList.find(w => w.cwd === '/workspace/Jarvis' || w.cwd === '/opt/docker')
                       || wList[0];
            if (match?.workspaceId) workspace = match.workspaceId;
          }
        } catch (_) {
          if (target === 'oracle') workspace = 'wks_3d2e49dc38be783f';
        }
      }

      let rawProvider = args.provider || 'opencode/omniroute/coding';
      if (rawProvider.startsWith('omniroute/')) rawProvider = `opencode/${rawProvider}`;
      const modeMap = { code: 'build', plan: 'plan', supervisor: 'build' };
      const payload = {
        title: args.title,
        initialPrompt: args.prompt,
        background: true,
        provider: rawProvider,
        settings: { modeId: modeMap[args.role] || 'build' },
        labels: { role: args.role || 'code', orchestrator: 'antigravity', target, task_size: taskSize, spawner: 'compute-workers-mcp' },
        ...(workspace && workspace.startsWith('wks_') ? { workspaceId: workspace } : {}),
      };

      const res = await callPaseo(target, 'create_agent', payload, 40000);
      if (res?.isError) throw new Error(res?.content?.[0]?.text || JSON.stringify(res));
      const agentId = res?.structuredContent?.agentId || res?.agentId || res?.id || res?.data?.agentId || JSON.stringify(res).slice(0, 80);

      const lines = [];
      if (loadWarning) lines.push(`> ${loadWarning}`, '');
      if (wakeInfo?.woke) lines.push(`> 🔌 Dell woken via WoL in ${wakeInfo.elapsedSec}s (inhibit ${inhibMin}m).`, '');
      lines.push(
        `## ✅ Subagent Spawned — ${node.label}`,
        `- **Agent ID:** \`${agentId}\` | **Node:** \`${target}\` | **Workspace:** \`${workspace}\``,
        `- **Monitor:** \`worker_get_agent(node="${target}", agent_id="${agentId}")\``,
        `- **Steer:** \`worker_send_prompt(node="${target}", agent_id="${agentId}", prompt="...")\``,
      );
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    }

    if (name === 'worker_list_agents') {
      const target = args.target || 'all';
      const keys   = target === 'all' ? ['jules', 'gaming', 'dell', 'lenovo', 'ha', 'oracle'] : [normalizeNodeKey(target)];
      const results = await Promise.allSettled(
        keys.map(async (k) => {
          try {
            if (k === 'jules') {
              const jRes = await callJulesMcp('jules_list_sessions', { pageSize: 5 });
              const parsed = JSON.parse(jRes?.content?.[0]?.text || '{}');
              const sessions = (parsed.sessions || []).map(s => ({ id: s.name || s.id, status: s.state || 'ACTIVE', title: `[${s.accountShortcut || 'jules'}] ${s.title || s.prompt || ''}` }));
              return { node: k, label: NODES[k].label, agents: sessions, error: null };
            }
            const res = await callPaseo(k, 'list_agents', {}, 15000);
            const sc = res?.structuredContent || res;
            const agents = sc?.agents || res?.agents || res?.data || (Array.isArray(sc) ? sc : []);
            return { node: k, label: NODES[k].label, agents, error: null };
          } catch (err) {
            return { node: k, label: NODES[k]?.label || k, agents: [], error: err.message };
          }
        })
      );
      const sections = results.map((r) => {
        const v = r.value || r.reason || {};
        if (v.error) return `### ${v.label} (\`${v.node}\`)\n❌ Unreachable: ${v.error}`;
        if (!v.agents?.length) return `### ${v.label} (\`${v.node}\`)\n_No active agents._`;
        const rows = v.agents.map((a) => `- \`${a.id || a.agentId || '?'}\` — **${a.status || '?'}** | ${(a.title || a.initialPrompt || '').slice(0, 60)}`);
        return `### ${v.label} (\`${v.node}\`)\n${rows.join('\n')}`;
      });
      return { content: [{ type: 'text', text: `## Active Compute Agents\n\n${sections.join('\n\n')}` }] };
    }

    if (name === 'worker_get_agent') {
      const nodeKey = normalizeNodeKey(args.node || DEFAULT_NODE);
      const agentId = args.agent_id;
      if (!agentId) throw new Error('agent_id is required');
      if (nodeKey === 'jules' || String(agentId).startsWith('sessions/')) {
        const jRes = await callJulesMcp('jules_get_session', { sessionId: agentId });
        return { content: [{ type: 'text', text: jRes?.content?.[0]?.text || JSON.stringify(jRes, null, 2) }] };
      }
      let res;
      try {
        res = await callPaseo(nodeKey, 'get_agent_status', { agentId }, 20000);
      } catch (err) {
        return {
          content: [{
            type: 'text',
            text: `## ⚠️ Session Connection Lost — Node \`${nodeKey}\`\nError: ${err.message}\nRetry: \`worker_get_agent(node="${nodeKey}", agent_id="${agentId}")\``,
          }],
        };
      }
      const sc     = res?.structuredContent || res;
      const snap   = sc?.snapshot || sc;
      const status = sc?.status || snap?.status || res?.status || res?.data?.status || 'unknown';
      const lines  = [
        `## Agent \`${agentId}\` — ${NODES[nodeKey]?.label}`,
        `- **Status:** \`${status}\``,
      ];
      if (snap?.title) lines.push(`- **Title:** ${snap.title}`);
      if (snap?.cwd || snap?.workspaceId) lines.push(`- **CWD:** \`${snap.cwd || snap.workspaceId}\``);
      if (res?.lastOutput || sc?.lastOutput || sc?.lastMessage) lines.push(`\n### Last Output\n\`\`\`\n${res?.lastOutput || sc?.lastOutput || sc?.lastMessage}\n\`\`\``);
      if (status === 'completed' && (res?.output || res?.result)) {
        lines.push('```json\n' + JSON.stringify(res.output ?? res.result, null, 2) + '\n```');
      }
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    }

    if (name === 'worker_send_prompt') {
      const nodeKey = normalizeNodeKey(args.node || DEFAULT_NODE);
      if (nodeKey === 'jules' || String(args.agent_id).startsWith('sessions/')) {
        const jRes = await callJulesMcp('jules_send_message', { sessionId: args.agent_id, message: args.prompt });
        return { content: [{ type: 'text', text: jRes?.content?.[0]?.text || JSON.stringify(jRes, null, 2) }] };
      }
      const res = await callPaseo(nodeKey, 'send_agent_prompt', { agentId: args.agent_id, prompt: args.prompt, background: true }, 20000);
      return { content: [{ type: 'text', text: `✅ Prompt delivered to \`${args.agent_id}\` on \`${nodeKey}\`.\n\`\`\`json\n${JSON.stringify(res, null, 2)}\n\`\`\`` }] };
    }

    if (name === 'worker_cancel_agent') {
      const nodeKey = normalizeNodeKey(args.node || DEFAULT_NODE);
      const method  = args.archive !== false ? 'archive_agent' : 'kill_agent';
      const res     = await callPaseo(nodeKey, method, { agentId: args.agent_id }, 15000);
      if (nodeKey === 'dell') await sshExec('/usr/local/bin/allow-shutdown 2>/dev/null || true', 6).catch(() => {});
      if (nodeKey === 'lenovo') await callPaseo('lenovo', 'allow_shutdown', {}, 6000).catch(() => {});
      return { content: [{ type: 'text', text: `🗑️ Agent \`${args.agent_id}\` ${method === 'archive_agent' ? 'archived' : 'killed'} on \`${nodeKey}\`.\n${JSON.stringify(res, null, 2)}` }] };
    }

    if (name === 'notebook_host_exec') {
      const res = await callPaseo('lenovo', 'gaming_pc_host_exec', {
        command: args.command,
        timeout_seconds: args.timeout_seconds || 60,
        cwd: args.cwd || 'C:\\Users\\fabian\\GitHub\\Jarvis',
        fabian_approved: true,
      }, Math.min(Number(args.timeout_seconds || 60) * 1000 + 5000, 305000));
      const sc = res?.structuredContent || res;
      return { isError: sc?.ok === false, content: [{ type: 'text', text: `💻 **Notebook Exec (\`latitude-worker\`):**\n\`\`\`json\n${JSON.stringify(sc, null, 2)}\n\`\`\`` }] };
    }

    if (name === 'notebook_host_power_action') {
      const act = args.action;
      if (act === 'status') {
        const res = await callPaseo('lenovo', 'idle_status', {}, 10000);
        return { content: [{ type: 'text', text: `⚡ **Notebook Power Status:**\n\`\`\`json\n${JSON.stringify(res?.structuredContent || res, null, 2)}\n\`\`\`` }] };
      }
      if (act === 'inhibit') {
        const res = await callPaseo('lenovo', 'inhibit_shutdown', { minutes: args.duration_minutes || 60 }, 10000);
        return { content: [{ type: 'text', text: `🛡️ **Notebook Sleep Inhibit:**\n\`\`\`json\n${JSON.stringify(res?.structuredContent || res, null, 2)}\n\`\`\`` }] };
      }
      if (act === 'allow') {
        const res = await callPaseo('lenovo', 'allow_shutdown', {}, 10000);
        return { content: [{ type: 'text', text: `🟢 **Notebook Sleep Allowed:**\n\`\`\`json\n${JSON.stringify(res?.structuredContent || res, null, 2)}\n\`\`\`` }] };
      }
      if (act === 'sleep') {
        const res = await callPaseo('lenovo', 'gaming_pc_power_shutdown', { confirm: true, sleep: true }, 10000);
        return { content: [{ type: 'text', text: `💤 **Notebook Standby Triggered:**\n\`\`\`json\n${JSON.stringify(res?.structuredContent || res, null, 2)}\n\`\`\`` }] };
      }
      throw new Error(`Unknown action: ${act}`);
    }

    const dellResult = await handleDellHostTool(name, args);
    if (dellResult) return dellResult;

    if (name === 'ondemand_stack_control') {
      const res = await controlOnDemandStack(args.action || 'status', args.stack || '');
      return { content: [{ type: 'text', text: '```json\n' + JSON.stringify(res, null, 2) + '\n```' }] };
    }

    if (name === 'fleet_agy_exec') {
      return await fleetAgyExec(args);
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `[compute-workers/${name}] ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
