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
  NODES, ALL_NODE_KEYS, DEFAULT_NODE, normalizeNodeKey, tcpReachable, bestPaseoHost, bestSshHost, sshExec,
  fireWol, ensureDellOnline, callJulesMcp, callPaseo, probeNodeLoad, taskSizeAdvice, controlOnDemandStack,
} from './shared/compute_nodes.js';
import { fleetAgyExec } from './shared/fleet_agy.js';

const NODE_ENUM = ['all', 'jules', 'gaming', 'dell', 'lenovo', 'ha', 'colab', 'oracle'];
const SPAWN_NODE_ENUM = ['jules', 'gaming', 'dell', 'lenovo', 'ha', 'colab', 'oracle'];

const server = new Server(
  { name: 'compute-workers', version: '3.2.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'worker_status',
      description:
        'Fetch CPU load, memory, disk, Paseo/Cloud reachability, and task-size advice for one or all compute worker nodes ("jules", "gaming", "dell", "lenovo", "ha", "colab", "oracle"). Default: "all". Dell OFFLINE = 100% available (auto-WoL). Notebook ("lenovo" / latitude-worker) = on-demand Windows 11 worker (no WoL). Gaming PC OFFLINE = requires Fabian Telegram approval to wake.',
      inputSchema: { type: 'object', properties: { target: { type: 'string', enum: NODE_ENUM, default: 'all' } } },
    },
    {
      name: 'worker_spawn_agent',
      description:
        'Spawn an autonomous coding subagent on any compute worker node ("jules", "gaming", "dell", "lenovo", "ha", "colab", "oracle"). ' +
        'Prio 1: "jules" (Google Jules 12-account Cloud Fleet). Prio 2: online "gaming" (RTX 3060 / Fabian-PC), "dell" (32 GB RAM DinD), or "lenovo" (Dell Latitude 7490 Windows 11 Notebook). Prio 3: auto-WoL "dell" (or "gaming" after Fabian Telegram approval). HA tasks use "ha".',
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' },
          title: { type: 'string', description: 'Short descriptive title (≤ 60 chars).' },
          prompt: { type: 'string', description: 'Full task instructions in English.' },
          role: { type: 'string', enum: ['code', 'plan', 'supervisor'], default: 'code' },
          provider: { type: 'string', default: 'omniroute/coding' },
          workspace: { type: 'string', description: 'Working directory or GitHub repo (e.g. FaserF/Jarvis for jules, /opt/docker for dell, C:\\Users\\fabian\\GitHub\\Jarvis for lenovo, /config for ha).' },
          task_size: { type: 'string', enum: ['small', 'medium', 'large'], default: 'medium' },
          inhibit_shutdown_minutes: { type: 'number', default: 90 },
          skip_load_check: { type: 'boolean', default: false },
        },
        required: ['title', 'prompt'],
      },
    },
    {
      name: 'worker_list_agents',
      description: 'List active and recent Paseo / Jules subagent sessions on one or all compute worker nodes ("all", "jules", "gaming", "dell", "lenovo", "ha", "colab", "oracle").',
      inputSchema: { type: 'object', properties: { target: { type: 'string', enum: NODE_ENUM, default: 'all' } } },
    },
    {
      name: 'worker_get_agent',
      description: 'Poll live status, progress, and output of a subagent session ("jules", "gaming", "dell", "lenovo", "ha", "colab", "oracle"). Persistent handle across MCP reconnects.',
      inputSchema: {
        type: 'object',
 properties: { node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' }, agent_id: { type: 'string', description: 'Paseo agent ID or Jules session ID.' }, }, required: ['agent_id'],
      },
    },
    {
      name: 'worker_send_prompt',
      description: 'Send a follow-up instruction, approval, or steering directive to a running Paseo or Jules subagent.',
      inputSchema: {
        type: 'object',
 properties: { node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' }, agent_id: { type: 'string' }, prompt: { type: 'string' }, }, required: ['agent_id', 'prompt'],
      },
    },
    {
      name: 'worker_cancel_agent',
      description: 'Cancel or archive a running Paseo subagent on a compute worker node. Releases Dell / Notebook idle inhibit if archiving.',
      inputSchema: {
        type: 'object',
 properties: { node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' }, agent_id: { type: 'string' }, archive: { type: 'boolean', default: true }, }, required: ['agent_id'],
      },
    },
    {
      name: 'worker_wake_dell',
      description: 'Explicitly wake the Dell Precision Worker via Home Assistant + OpenWrt Switch-Chip Wake-on-LAN and set idle-shutdown inhibit.',
      inputSchema: {
        type: 'object',
 properties: { wait_for_boot: { type: 'boolean', default: true }, inhibit_minutes: { type: 'number', default: 90 }, },
      },
    },
    {
      name: 'notebook_host_exec',
      description: 'Execute PowerShell commands autonomously on the Windows 11 Notebook Worker (example.invalid / "lenovo") when online.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'PowerShell command to execute on the notebook worker' },
          timeout_seconds: { type: 'number', default: 60 },
          cwd: { type: 'string', default: 'C:\\Users\\fabian\\GitHub\\Jarvis' },
        },
        required: ['command'],
      },
    },
    {
      name: 'notebook_host_power_action',
      description: 'Inspect or control power state and 20-minute idle sleep inhibit on the Windows 11 Notebook Worker (latitude-worker): status, inhibit, allow, or sleep.',
      inputSchema: {
        type: 'object',
 properties: { action: { type: 'string', enum: ['status', 'inhibit', 'allow', 'sleep'] }, duration_minutes: { type: 'number', default: 60 }, },
        required: ['action'],
      },
    },
    {
      name: 'dell_host_exec',
      description: 'Execute arbitrary shell commands as root on the Dell Precision worker host (example.invalid) via SSH. Auto-wakes Dell if sleeping.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Bash command to execute on Dell Precision' },
          timeout_seconds: { type: 'number', default: 60 },
          cwd: { type: 'string', default: '/root' },
        },
        required: ['command'],
      },
    },
    {
      name: 'dell_host_get_status',
      description: 'Get full Dell Precision host status: uptime, CPU load, memory/swap, disk space, network, WoL, idle counter, inhibit lock, and Docker containers.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'dell_host_list_dir',
      description: 'List directory contents with file types, permissions, and sizes on the Dell Precision host filesystem.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', default: '/opt/docker' },
          show_hidden: { type: 'boolean', default: false },
        },
        required: ['path'],
      },
    },
    {
      name: 'dell_host_read_file',
      description: 'Read file contents from Dell Precision host filesystem with line-range slicing.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          start_line: { type: 'number', default: 1 },
          end_line: { type: 'number', default: 200 },
        },
        required: ['path'],
      },
    },
    {
      name: 'dell_host_write_file',
      description: 'Write or overwrite file contents on Dell Precision host filesystem with Base64 transport.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
          mode: { type: 'string', default: '0644' },
        },
        required: ['path', 'content'],
      },
    },
    {
      name: 'dell_host_docker_ps',
      description: 'List Docker containers running or stopped on Dell Precision.',
      inputSchema: {
        type: 'object',
        properties: { all: { type: 'boolean', default: true } },
      },
    },
    {
      name: 'dell_host_docker_logs',
      description: 'Fetch recent log lines from any Docker container running on Dell Precision.',
      inputSchema: {
        type: 'object',
        properties: {
          container: { type: 'string' },
          tail: { type: 'number', default: 50 },
        },
        required: ['container'],
      },
    },
    {
      name: 'dell_host_power_action',
      description: 'Inspect or control power state and idle daemon on Dell Precision: status, inhibit, allow, reboot, or poweroff.',
      inputSchema: {
        type: 'object',
 properties: { action: { type: 'string', enum: ['status', 'inhibit', 'allow', 'reboot', 'poweroff'] }, duration_minutes: { type: 'number', default: 60 }, }, required: ['action'],
      },
    },
    {
      name: 'ondemand_stack_control',
      description: 'Start, stop, or inspect on-demand Komodo stacks ("android-virtual", "video-factory", "video-factory-oracle", "ha-test", "pr-agent").',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'start', 'stop'], default: 'status' },
          stack: { type: 'string', description: 'Stack name (e.g. android-virtual, video-factory, ha-test, pr-agent)' },
        },
        required: ['action'],
      },
    },
    {
      name: 'fleet_agy_exec',
      description: 'Execute Google Antigravity CLI (agy) autonomously on any fleet worker node ("oracle", "dell", "lenovo"). Default target is "oracle". Wakes Dell via WoL if offline.',
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'The task instruction for the Antigravity agent.' },
          target: { type: 'string', enum: ['oracle', 'dell', 'lenovo', 'notebook'], default: 'oracle', description: 'Target node (default: "oracle").' },
          mode: { type: 'string', enum: ['auto', 'accept-edits', 'plan'], default: 'auto' },
          model: { type: 'string', description: 'Model to use (e.g. gemini-2.5-pro, fast-cascade).' },
          effort: { type: 'string', enum: ['low', 'medium', 'high'], default: 'medium' },
          timeout_seconds: { type: 'number', default: 120 },
          cwd: { type: 'string', description: 'Working directory on target host.' },
        },
        required: ['prompt'],
      },
    },
  ],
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

    if (name === 'worker_wake_dell') {
      const inhibMin = Number(args.inhibit_minutes || 90);
      if (args.wait_for_boot === false) {
        await fireWol();
        return { content: [{ type: 'text', text: '🔌 WoL packet sent to Dell Precision via Home Assistant (no boot-wait).' }] };
      }
      const result = await ensureDellOnline(90, inhibMin);
      return {
        content: [{
          type: 'text',
          text: result.alreadyOnline
            ? `ℹ️ Dell already online. Inhibit lock refreshed to ${inhibMin}m.`
            : `✅ Dell booted via WoL in ${result.elapsedSec}s. Inhibit lock set to ${inhibMin}m.`,
        }],
      };
    }

    if (name === 'dell_host_exec') {
      await ensureDellOnline(90, 60);
      const timeout = Math.min(Number(args.timeout_seconds || 60), 300);
      const res = await sshExec(args.command, timeout, args.cwd || '/root');
      let text = `Exit Code: ${res.exitCode}\n`;
      if (res.stdout) text += `\nSTDOUT:\n${res.stdout}`;
      if (res.stderr) text += `\nSTDERR:\n${res.stderr}`;
      return { isError: !res.ok, content: [{ type: 'text', text }] };
    }

    if (name === 'dell_host_get_status') {
      const sshReach = await bestSshHost('dell');
      if (!sshReach) {
        return { content: [{ type: 'text', text: '💤 Dell Precision is currently OFFLINE (100% available for WoL).' }] };
      }
      const script = [
        'echo "=== UPTIME & LOAD ===" && uptime',
        'echo "=== MEMORY ===" && free -h',
        'echo "=== DISK ===" && df -h / /boot/efi 2>/dev/null',
        'echo "=== WOL & IDLE DAEMON ==="',
        'echo "Idle Counter: $(cat /var/run/idle_counter 2>/dev/null || echo 0) min (Threshold: 20 min)"',
        'if [ -f /var/run/inhibit_idle_shutdown ]; then EXPIRE=$(cat /var/run/inhibit_idle_shutdown 2>/dev/null || echo 0); echo "Inhibit Lock: ACTIVE (expires: $(date -d @$EXPIRE 2>/dev/null || echo $EXPIRE))"; else echo "Inhibit Lock: NONE"; fi',
        'echo "=== DOCKER ===" && docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Image}}"',
      ].join('\n');
      const res = await sshExec(script, 15);
      return { isError: !res.ok, content: [{ type: 'text', text: `💻 **Dell Precision Status:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
    }

    if (name === 'dell_host_list_dir') {
      await ensureDellOnline(90, 60);
      const targetPath = args.path || '/opt/docker';
      const flags = args.show_hidden ? '-la' : '-l';
      const safePath = targetPath.replace(/'/g, "'\\''");
      const res = await sshExec(`ls ${flags} '${safePath}'`, 10);
      return { isError: !res.ok, content: [{ type: 'text', text: `📂 **Dell Directory \`${targetPath}\`:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
    }

    if (name === 'dell_host_read_file') {
      await ensureDellOnline(90, 60);
      const targetPath = args.path;
      const start = Math.max(1, Number(args.start_line || 1));
      const end = Math.max(start, Number(args.end_line || start + 199));
      const safePath = targetPath.replace(/'/g, "'\\''");
      const cmd = `if [ -f '${safePath}' ]; then sed -n '${start},${end}p' '${safePath}'; else echo "File not found: ${safePath}"; exit 1; fi`;
      const res = await sshExec(cmd, 15);
      return { isError: !res.ok, content: [{ type: 'text', text: `📄 **Dell File \`${targetPath}\` (Lines ${start}-${end}):**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
    }

    if (name === 'dell_host_write_file') {
      await ensureDellOnline(90, 60);
      const targetPath = args.path;
      const safePath = targetPath.replace(/'/g, "'\\''");
      const b64 = Buffer.from(args.content || '', 'utf-8').toString('base64');
      const mode = String(args.mode || '0644').replace(/[^0-7]/g, '') || '0644';
      const cmd = `dir=$(dirname '${safePath}') && mkdir -p "$dir" && echo '${b64}' | base64 -d > '${safePath}' && chmod ${mode} '${safePath}' && ls -l '${safePath}'`;
      const res = await sshExec(cmd, 15);
      return {
        isError: !res.ok,
        content: [{ type: 'text', text: res.ok ? `✅ File written: \`${targetPath}\`\n\`\`\`\n${res.stdout}\n\`\`\`` : `❌ Failed to write \`${targetPath}\`:\n${res.stderr}` }],
      };
    }

    if (name === 'dell_host_docker_ps') {
      await ensureDellOnline(90, 60);
      const res = await sshExec(`docker ps ${args.all !== false ? '-a' : ''} --format "table {{.ID}}\\t{{.Names}}\\t{{.Status}}\\t{{.Ports}}\\t{{.Image}}"`, 10);
      return { isError: !res.ok, content: [{ type: 'text', text: `🐳 **Dell Docker Containers:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
    }
    if (name === 'dell_host_docker_logs') {
      await ensureDellOnline(90, 60);
      const tail = Math.min(Number(args.tail || 50), 500);
      const res = await sshExec(`docker logs --tail ${tail} "${args.container}"`, 15);
      return { isError: !res.ok, content: [{ type: 'text', text: `📋 **Logs for \`${args.container}\` (${tail} lines):**\n\`\`\`\n${res.stdout || res.stderr || 'No output.'}\n\`\`\`` }] };
    }
    if (name === 'dell_host_power_action') {
      const action = args.action;
      if (action === 'status') {
        const cmd = `/usr/local/bin/idle-shutdown.sh 2>&1 || true; cat /var/run/idle_counter 2>/dev/null; [ -f /var/run/inhibit_idle_shutdown ] && echo "Lock: $(cat /var/run/inhibit_idle_shutdown)" || echo "Lock: NONE"`;
        const res = await sshExec(cmd, 10);
        return { content: [{ type: 'text', text: `⚡ **Power Status:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
      }
      if (action === 'inhibit') {
        const res = await sshExec(`/usr/local/bin/inhibit-shutdown ${Number(args.duration_minutes || 60)}`, 10);
        return { content: [{ type: 'text', text: `🛡️ **Shutdown Inhibit:** ${res.stdout || res.stderr}` }] };
      }
      if (action === 'allow') {
        const res = await sshExec('/usr/local/bin/allow-shutdown', 10);
        return { content: [{ type: 'text', text: `🟢 **Shutdown Allowed:** ${res.stdout || res.stderr}` }] };
      }
      if (action === 'reboot' || action === 'poweroff') {
        await sshExec(`/usr/local/bin/allow-shutdown 2>/dev/null; systemctl ${action} --no-block`, 10);
        return { content: [{ type: 'text', text: `⏻ ${action} command issued to Dell Precision.` }] };
      }
      throw new Error(`Unknown action: ${action}`);
    }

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
