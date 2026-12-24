export const NODE_ENUM = ['all', 'jules', 'gaming', 'dell', 'lenovo', 'ha', 'colab', 'oracle'];
export const SPAWN_NODE_ENUM = ['jules', 'gaming', 'dell', 'lenovo', 'ha', 'colab', 'oracle'];

export const COMPUTE_WORKER_TOOLS = [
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
      properties: {
        node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' },
        agent_id: { type: 'string', description: 'Paseo agent ID or Jules session ID.' },
      },
      required: ['agent_id'],
    },
  },
  {
    name: 'worker_send_prompt',
    description: 'Send a follow-up instruction, approval, or steering directive to a running Paseo or Jules subagent.',
    inputSchema: {
      type: 'object',
      properties: {
        node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' },
        agent_id: { type: 'string' },
        prompt: { type: 'string' },
      },
      required: ['agent_id', 'prompt'],
    },
  },
  {
    name: 'worker_cancel_agent',
    description: 'Cancel or archive a running Paseo subagent on a compute worker node. Releases Dell / Notebook idle inhibit if archiving.',
    inputSchema: {
      type: 'object',
      properties: {
        node: { type: 'string', enum: SPAWN_NODE_ENUM, default: 'dell' },
        agent_id: { type: 'string' },
        archive: { type: 'boolean', default: true },
      },
      required: ['agent_id'],
    },
  },
  {
    name: 'worker_wake_dell',
    description: 'Explicitly wake the Dell Precision Worker via Home Assistant + OpenWrt Switch-Chip Wake-on-LAN and set idle-shutdown inhibit.',
    inputSchema: {
      type: 'object',
      properties: {
        wait_for_boot: { type: 'boolean', default: true },
        inhibit_minutes: { type: 'number', default: 90 },
      },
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
      properties: {
        action: { type: 'string', enum: ['status', 'inhibit', 'allow', 'sleep'] },
        duration_minutes: { type: 'number', default: 60 },
      },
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
      properties: {
        action: { type: 'string', enum: ['status', 'inhibit', 'allow', 'reboot', 'poweroff'] },
        duration_minutes: { type: 'number', default: 60 },
      },
      required: ['action'],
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
];
