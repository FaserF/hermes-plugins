export const GAMING_PC_TOOLS = [
  {
    name: 'gaming_pc_health_check',
    description: 'Check if Fabian Gaming PC (example.invalid, RTX 3060 12GB VRAM, i5-12400F) is ON or OFF, and inspect GPU, CPU, RAM, disk space (C:/D:/E:), and active OpenCode/Antigravity/Hermes sessions.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gaming_pc_power_start',
    description: 'Start Fabian Gaming PC via Home Assistant Desk Power (input_boolean.fabian_pc_strom -> switch.fabian_schreibtisch) followed by OpenWrt Integration Wake-on-LAN (button.fabian_pc_lan_wake_on_lan). CRITICAL: Starting the Gaming PC ALWAYS requires explicit approval from Fabian in Telegram first (fabian_approved=true)! (Note: Only Dell Notebook may be woken without asking.)',
    inputSchema: {
      type: 'object',
      properties: {
        fabian_approved: {
          type: 'boolean',
          description: 'MUST be true ONLY after Fabian explicitly approved starting the Gaming PC in Telegram.',
        },
        wait_for_boot: { type: 'boolean', default: true },
        timeout_seconds: { type: 'number', default: 35 },
      },
      required: ['fabian_approved'],
    },
  },
  {
    name: 'gaming_pc_power_shutdown',
    description: 'Gracefully shut down the Windows Gaming PC after completing a task, and optionally turn off Desk Power (input_boolean.fabian_pc_strom) once offline.',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: true },
        turn_off_desk_power_after_shutdown: {
          type: 'boolean',
          default: false,
          description: 'If true, waits 35s for Windows shutdown and then turns off input_boolean.fabian_pc_strom.',
        },
      },
      required: ['confirm'],
    },
  },
  {
    name: 'gaming_pc_hermes_task',
    description: 'Delegate an intelligent local task to the Gaming PC Hermes Worker Agent (system diagnosis, safe cleanup planning, local workflow, GPU workload). Enforces strict safety guardrails.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed task instruction for the local Gaming PC Hermes Agent' },
        mode: { type: 'string', enum: ['analyze', 'execute_approved'], default: 'analyze' },
        fabian_approved: { type: 'boolean', default: false },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'gaming_pc_cleanup_analyze',
    description: 'Safely analyze disk usage (C:, D:, E:), top RAM/CPU processes, 100% safe temp/cache directories, and large Downloads/folders on the Gaming PC WITHOUT deleting any files.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gaming_pc_cleanup_execute',
    description: 'Execute approved cleanup on the Gaming PC. Requires fabian_approved=true after presenting the analysis report to Fabian in Telegram. Protected personal directories are hard-blocked.',
    inputSchema: {
      type: 'object',
      properties: {
        fabian_approved: { type: 'boolean', description: 'Must be true after Fabian approves the cleanup list in Telegram' },
        target_ids: { type: 'array', items: { type: 'string' }, description: 'Safe cache IDs: user_temp, win_temp, npm_cache, pip_cache, nv_dx_cache, crash_dumps' },
        custom_paths: { type: 'array', items: { type: 'string' }, description: 'Specific non-protected paths Fabian approved' },
      },
      required: ['fabian_approved'],
    },
  },
  {
    name: 'gaming_pc_paseo_create_agent',
    description: 'Spawn a headless OpenCode, Kilo Code, or Antigravity agent on the Gaming PC (example.invalid:6767) at BelowNormal CPU priority.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title' },
        initialPrompt: { type: 'string', description: 'Detailed prompt in English' },
        provider: { type: 'string', enum: ['opencode-gaming', 'antigravity-gaming', 'kilo-gaming'], default: 'opencode-gaming' },
        role: { type: 'string', enum: ['code', 'plan', 'supervisor'], default: 'code' },
        workspace: { type: 'string', default: 'C:\\Users\\fabia\\GitHub\\Jarvis' },
      },
      required: ['title', 'initialPrompt'],
    },
  },
  {
    name: 'gaming_pc_paseo_list_agents',
    description: 'List active and recent headless OpenCode / Antigravity agents on the Gaming PC.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gaming_pc_paseo_get_agent_status',
    description: 'Get status and output logs of a headless agent running on the Gaming PC.',
    inputSchema: {
      type: 'object',
      properties: { agentId: { type: 'string' } },
      required: ['agentId'],
    },
  },
  {
    name: 'gaming_pc_browser_task',
    description: 'Control local Google Chrome or Microsoft Edge on the Gaming PC to inspect websites/chats (e.g., eBay Kleinanzeigen https://www.kleinanzeigen.de/m-nachrichten.html), extract messages, capture screenshots, and draft replies. Sending a reply ALWAYS requires fabian_approved=true!',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', default: 'https://www.kleinanzeigen.de/m-nachrichten.html', description: 'Target URL to inspect' },
        browser: { type: 'string', enum: ['edge', 'chrome'], default: 'edge', description: 'Use local Microsoft Edge or Google Chrome on the Gaming PC' },
        instruction: { type: 'string', description: 'What to check or draft (e.g., check latest eBay Kleinanzeigen chat and draft reply)' },
        mode: { type: 'string', enum: ['inspect', 'send_approved'], default: 'inspect' },
        approved_reply_text: { type: 'string', description: 'Exact reply text approved by Fabian (only used when mode=send_approved)' },
        fabian_approved: { type: 'boolean', default: false, description: 'Must be true to send/submit any message' },
      },
      required: ['instruction'],
    },
  },
  {
    name: 'gaming_pc_prepare_ready',
    description: 'Wake the Gaming PC (if offline and fabian_approved=true) and run the complete Pre-Flight Update & Ready pipeline: Winget-AutoUpdate Scheduled Task, winget upgrade --all, UniGetUI daemon, NVIDIA App driver self-update & GPU check, Windows Update scan/download (no forced reboot), and launch Steam silently so games/shaders update before Fabian sits down.',
    inputSchema: {
      type: 'object',
      properties: {
        fabian_approved: { type: 'boolean', default: true, description: 'True when Fabian requested starting/preparing his PC' },
        components: {
          type: 'array',
          items: { type: 'string', enum: ['winget', 'wau', 'unigetui', 'nvidia', 'windows_update', 'steam'] },
          default: ['winget', 'wau', 'unigetui', 'nvidia', 'windows_update', 'steam'],
        },
        background: { type: 'boolean', default: false, description: 'If true, runs asynchronously on Gaming PC and pushes completion via Paseo webhook' },
      },
    },
  },
  {
    name: 'gaming_pc_app_control',
    description: 'Inspect, start, or stop desktop applications on the Gaming PC (steam, chrome, edge, nvidia, unigetui, or custom executable). Closing apps requires fabian_approved=true.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_running', 'start', 'stop'], default: 'list_running' },
        app: { type: 'string', description: 'App name: steam, chrome, edge, nvidia, unigetui, or process name' },
        custom_command: { type: 'string', description: 'Optional full path to executable when starting a custom app' },
        args: { type: 'array', items: { type: 'string' }, default: [] },
        fabian_approved: { type: 'boolean', default: false },
      },
      required: ['action'],
    },
  },
  {
    name: 'gaming_pc_host_exec',
    description: 'Execute a PowerShell command on the Gaming PC at BelowNormal priority. Destructive commands require fabian_approved=true.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'PowerShell command to run' },
        cwd: { type: 'string', default: 'C:\\Users\\fabia' },
        timeout_seconds: { type: 'number', default: 60 },
        fabian_approved: { type: 'boolean', default: false },
      },
      required: ['command'],
    },
  },
  {
    name: 'windows_mcp_call',
    description: 'Execute any of the 21 native CursorTouch/Windows-MCP tools on the Gaming PC (http://localhost/mcp): Snapshot (full UIAutomation tree + use_dom=true for browser DOM), Screenshot (supports region=[l,t,r,b] & display=[0]), Click, Type, Scroll, Move, Shortcut, Wait, WaitFor, App (launch/switch/resize), DisplayInventory (5120x1440 DPI-aware), Process, PowerShell, FileSystem, Scrape, MultiSelect, MultiEdit, Clipboard, Notification, Registry, ControlStatus. Destructive actions (PowerShell delete/shutdown, Registry write/delete, FileSystem delete, Process kill) require fabian_approved=true.',
    inputSchema: {
      type: 'object',
      properties: {
        tool: {
          type: 'string',
          enum: ['Snapshot', 'Screenshot', 'Click', 'Type', 'Scroll', 'Move', 'Shortcut', 'Wait', 'WaitFor', 'App', 'DisplayInventory', 'Process', 'PowerShell', 'FileSystem', 'Scrape', 'MultiSelect', 'MultiEdit', 'Clipboard', 'Notification', 'Registry', 'ControlStatus'],
          default: 'Snapshot',
          description: 'Native CursorTouch/Windows-MCP tool name',
        },
        tool_args: { type: 'object', default: {}, description: 'Arguments passed directly to the CursorTouch/Windows-MCP tool' },
        fabian_approved: { type: 'boolean', default: false, description: 'Must be true after Fabian confirms in Telegram when executing destructive operations' },
      },
      required: ['tool'],
    },
  },
  {
    name: 'windows_use_task',
    description: 'Execute an autonomous multi-step Windows GUI sub-agent task via windows-use (zero idle overhead, local UIA/vision loop via OmniRoute). Runs completely on Fabian-PC in one call, saving ~90% tokens. Sensitive/destructive tasks require fabian_approved=true.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Autonomous task prompt for windows-use' },
        mode: { type: 'string', enum: ['flash', 'normal'], default: 'flash', description: 'flash (fast structured prompt) or normal' },
        browser: { type: 'string', enum: ['edge', 'chrome'], default: 'edge', description: 'Target browser for web tasks' },
        max_steps: { type: 'number', default: 10, description: 'Max execution steps (1-25)' },
        use_vision: { type: 'boolean', default: false, description: 'Include screenshots for LLM' },
        model: { type: 'string', default: 'fast-cascade', description: 'OmniRoute model name' },
        fabian_approved: { type: 'boolean', default: false, description: 'Must be true after Fabian confirms in Telegram if task is sensitive or destructive' },
      },
      required: ['task'],
    },
  },
];
