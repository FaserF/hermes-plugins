import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const JARVIS_HUB_URL = (process.env.JARVIS_HUB_URL || 'http://localhost').replace(/\/$/, '');
const HA_TAILSCALE_URL = (process.env.HA_TAILSCALE_URL || 'http://localhost').replace(/\/$/, '');
const MOBILE_TOKEN = process.env.MOBILE_LINK_TOKEN || process.env.HUB_SHARED_SECRET || process.env.HERMES_API_KEY || '';

const server = new Server(
  { name: 'hermes-link-mobile', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

async function callMobileApi(pathname, method = 'GET', body = null, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { 'Content-Type': 'application/json' };
  if (MOBILE_TOKEN) {
    headers['Authorization'] = `Bearer ${MOBILE_TOKEN}`;
    headers['X-Mobile-Token'] = MOBILE_TOKEN;
  }
  try {
    const res = await fetch(`${JARVIS_HUB_URL}${pathname}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function probeTcp(host, port, timeoutMs = 1500) {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function ensureVirtualAndroid() {
  return process.env.VIRTUAL_ANDROID_ADB || '127.0.0.1:5555';
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'mobile_get_status',
      description: 'Get live status of Android devices (Primary: 24/7 Virtual Android Testbed "virtual-pixel" on Oracle VM, or physical "pixel-10-pro" when specified): battery %, charging state, WiFi SSID, Tailscale state, DND/ringer mode, clipboard, and recent notifications/SMS/calls.',
      inputSchema: {
        type: 'object',
        properties: {
          device_id: { type: 'string', description: 'Device ID to query (defaults to "virtual-pixel" for autonomous agent actions)', default: 'virtual-pixel' },
        },
      },
    },
    {
      name: 'mobile_notifications_manage',
      description: 'List active Android notifications, dismiss a notification, or send an inline reply (e.g. WhatsApp, Signal, Telegram). CRITICAL: Sending an inline reply ALWAYS requires fabian_approved=true after showing Fabian the draft!',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'dismiss', 'reply'], default: 'list' },
          notification_id: { type: 'string', description: 'Notification key/ID for dismiss or reply' },
          reply_text: { type: 'string', description: 'Approved inline reply text' },
          fabian_approved: { type: 'boolean', default: false, description: 'MUST be true to send an inline reply' },
        },
        required: ['action'],
      },
    },
    {
      name: 'mobile_sms_manage',
      description: 'List recent SMS messages or send an SMS via the Android smartphone. CRITICAL: Sending an SMS ALWAYS requires fabian_approved=true after Fabian confirms the recipient and text!',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'send'], default: 'list' },
          to: { type: 'string', description: 'Recipient phone number' },
          message: { type: 'string', description: 'SMS text body' },
          fabian_approved: { type: 'boolean', default: false, description: 'MUST be true to send SMS' },
        },
        required: ['action'],
      },
    },
    {
      name: 'mobile_call_control',
      description: 'Inspect call logs, place a phone call, or end/mute an active call on the Android smartphone. Placing a call requires fabian_approved=true.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list_calls', 'place_call', 'end_call', 'answer_call'], default: 'list_calls' },
          number: { type: 'string', description: 'Phone number to dial when action=place_call' },
          fabian_approved: { type: 'boolean', default: false },
        },
        required: ['action'],
      },
    },
    {
      name: 'mobile_device_control',
      description: 'Control Android hardware/system toggles: DND mode, ringer mode (silent/vibrate/normal), media volume, flashlight (torch), clipboard read/write, launch an installed app, or ring phone (Find My Phone).',
      inputSchema: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            enum: ['set_dnd', 'set_ringer', 'set_volume', 'set_torch', 'set_clipboard', 'launch_app', 'find_my_phone', 'list_apps', 'list_photos'],
          },
          value: { type: 'string', description: 'Target value (e.g. "on"/"off", "silent"/"vibrate"/"normal", volume 0-100, package name, or clipboard text)' },
        },
        required: ['command'],
      },
    },
    {
      name: 'mobile_ui_automate',
      description: 'Autonomous Android UI inspection & control via AccessibilityService (similar to Playwright on PC): dump the current screen UI node hierarchy, take a screen snapshot, tap coordinates/text, swipe, or type text.',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: ['dump_ui_tree', 'take_screenshot', 'tap', 'swipe', 'input_text', 'press_back', 'press_home'],
          },
          x: { type: 'number', description: 'X coordinate for tap or swipe start' },
          y: { type: 'number', description: 'Y coordinate for tap or swipe start' },
          end_x: { type: 'number', description: 'End X coordinate for swipe' },
          end_y: { type: 'number', description: 'End Y coordinate for swipe' },
          text: { type: 'string', description: 'Selector text to click or text to input' },
        },
        required: ['operation'],
      },
    },
    {
      name: 'mobile_tailscale_wake_sync',
      description: 'Wake the smartphone over Tailscale / Home Assistant OS Tailscale router (example.invalid) via high-priority push ping so it immediately opens the bidirectional WebSocket to Hermes when away from home.',
      inputSchema: {
        type: 'object',
        properties: {
          reason: { type: 'string', default: 'On-demand Hermes Link session request' },
        },
      },
    },
    {
      name: 'mobile_voice_call_fabian',
      description: 'Initiate an incoming real-time voice call from Hermes Agent to Fabian across ALL Hermes Link apps simultaneously (Android full-screen incoming call ringer, Windows Desktop IncomingCallModal + toast, Web Push, and Telegram). Use for urgent alerts, critical decisions, or when Fabian asks Hermes to call him.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short call topic displayed on the incoming call screen' },
          message: { type: 'string', description: 'Spoken German greeting/explanation spoken immediately when Fabian answers the call' },
          urgency: { type: 'string', enum: ['normal', 'high', 'critical'], default: 'high' },
        },
        required: ['title', 'message'],
      },
    },
    {
      name: 'jarvis_initiate_call',
      description: 'Alias for mobile_voice_call_fabian: Ring Fabian across Hermes Link Android, Windows Desktop, Web App, and Telegram with an interactive voice call.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short call topic displayed on the incoming call screen' },
          message: { type: 'string', description: 'Spoken German greeting/explanation spoken immediately when Fabian answers the call' },
          urgency: { type: 'string', enum: ['normal', 'high', 'critical'], default: 'high' },
        },
        required: ['title', 'message'],
      },
    },
    {
      name: 'virtual_android_power',
      description: 'Control On-Demand Virtual Android 15 testbed on Dell Worker (127.0.0.1:5555): check status, wake/start (WoL + Redroid boot), or stop immediately.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'start', 'stop'], default: 'status' },
          inhibit_minutes: { type: 'number', description: 'Optional idle inhibit window in minutes when starting (default 20)' },
        },
        required: ['action'],
      },
    },
    {
      name: 'virtual_android_adb',
      description: 'Execute direct ADB command on the 24/7 Virtual Android 15 testbed (127.0.0.1:5555 on Dell Worker). Supports shell, monkey, input tap/swipe/text, dumpsys, logcat, and package manager. Use for autonomous E2E testing and bug reproduction without touching Fabian physical phone.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'ADB subcommand and arguments (e.g. "shell input tap 500 1000", "shell logcat -d", "shell dumpsys package de.fabiseitz.hermeslink")' },
        },
        required: ['command'],
      },
    },
    {
      name: 'virtual_android_screenshot',
      description: 'Capture instant high-resolution screenshot from 24/7 Virtual Android testbed (127.0.0.1:5555 on Dell Worker) for vision inspection, OCR, and UI verification. Returns base64 PNG data.',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'virtual_android_power': {
        const res = await callMobileApi(
          '/api/ondemand',
          'POST',
          {
            stack: 'android-virtual',
            action: args.action || 'status',
            inhibit_minutes: args.inhibit_minutes,
          },
          args.action === 'start' ? 125000 : 25000
        );
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'virtual_android_adb': {
        const { exec } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execAsync = promisify(exec);
        const adbTarget = await ensureVirtualAndroid();
        const host = process.env.ADB_HOST || '127.0.0.1';
        const key = process.env.ADB_SSH_KEY || '/app/data/keys/id_ed25519';
        const user = process.env.ADB_SSH_USER || 'ubuntu';
        const safeArgs = String(args.command || '').replace(/"/g, '\\"');
        const cmdStr = `ssh -i ${key} -o StrictHostKeyChecking=no ${user}@${host} "adb -s ${adbTarget} ${safeArgs}"`;
        const res = await execAsync(cmdStr, { timeout: 25000 });
        return { content: [{ type: 'text', text: res.stdout || res.stderr || 'OK' }] };
      }

      case 'virtual_android_screenshot': {
        const { exec } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execAsync = promisify(exec);
        const adbTarget = await ensureVirtualAndroid();
        const host = process.env.ADB_HOST || '127.0.0.1';
        const key = process.env.ADB_SSH_KEY || '/app/data/keys/id_ed25519';
        const user = process.env.ADB_SSH_USER || 'ubuntu';
        const cmdStr = `ssh -i ${key} -o StrictHostKeyChecking=no ${user}@${host} "adb -s ${adbTarget} exec-out screencap -p | base64 -w 0"`;
        const res = await execAsync(cmdStr, { timeout: 20000, maxBuffer: 10 * 1024 * 1024 });
        return {
          content: [
            { type: 'text', text: 'Screenshot captured from 24/7 Virtual Android Testbed:' },
            { type: 'image', data: res.stdout.trim(), mimeType: 'image/png' },
          ],
        };
      }

      case 'mobile_get_status': {
        const status = await callMobileApi('/api/v1/mobile/status', 'GET');
        return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
      }

      case 'mobile_notifications_manage': {
        if (args.action === 'list') {
          const status = await callMobileApi('/api/v1/mobile/status', 'GET');
          return { content: [{ type: 'text', text: JSON.stringify(status.notifications || [], null, 2) }] };
        }
        const rpcAction = args.action === 'reply' ? 'notification_reply' : 'notification_dismiss';
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: rpcAction,
          params: {
            notification_id: args.notification_id,
            reply_text: args.reply_text || '',
            fabian_approved: Boolean(args.fabian_approved),
          },
        });
        return { isError: Boolean(res.blocked || !res.ok), content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_sms_manage': {
        if (args.action === 'list') {
          const status = await callMobileApi('/api/v1/mobile/status', 'GET');
          return { content: [{ type: 'text', text: JSON.stringify(status.sms || [], null, 2) }] };
        }
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: 'send_sms',
          params: {
            to: args.to,
            message: args.message,
            fabian_approved: Boolean(args.fabian_approved),
          },
        });
        return { isError: Boolean(res.blocked || !res.ok), content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_call_control': {
        if (args.action === 'list_calls') {
          const status = await callMobileApi('/api/v1/mobile/status', 'GET');
          return { content: [{ type: 'text', text: JSON.stringify(status.calls || [], null, 2) }] };
        }
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: args.action,
          params: {
            number: args.number || '',
            fabian_approved: Boolean(args.fabian_approved),
          },
        });
        return { isError: Boolean(res.blocked || !res.ok), content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_device_control': {
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: args.command,
          params: { value: args.value || '' },
        });
        return { isError: !res.ok, content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_ui_automate': {
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: `ui_${args.operation}`,
          params: {
            x: args.x,
            y: args.y,
            end_x: args.end_x,
            end_y: args.end_y,
            text: args.text || '',
          },
        });
        return { isError: !res.ok, content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_tailscale_wake_sync': {
        const res = await callMobileApi('/api/v1/mobile/command', 'POST', {
          action: 'wake_sync',
          params: {
            reason: args.reason || 'On-demand Hermes Link session request',
            tailscale_gateway: HA_TAILSCALE_URL,
          },
        });
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'mobile_voice_call_fabian':
      case 'jarvis_initiate_call': {
        const res = await callMobileApi('/api/calls/incoming', 'POST', {
          title: args.title || 'Hermes Agent Anruf',
          message: args.message || 'Hallo Fabian, hier ist Hermes mit einem wichtigen Update.',
          urgency: args.urgency || 'high',
        });
        return { isError: !res.ok, content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      default:
        throw new Error(`Unknown mobile tool: ${name}`);
    }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Hermes Link Mobile MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
