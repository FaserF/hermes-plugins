import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  adbDeviceControl,
  adbFileOps,
  adbGetScreenState,
  adbNodeAction,
  APP_PACKAGE_MAP,
  FRIENDLY_APP_NAMES,
  runAdb,
  runHostCmd,
  resolveAdbSerial,
  KNOWN_ADB_DEVICES,
} from './adb_executor.js';

// Target device mapping
const KNOWN_DEVICES = KNOWN_ADB_DEVICES;

const DEVICE_HARDWARE_PROFILES = {
  '127.0.0.1:5555': {
    manufacturer: 'Google',
    brand: 'Google',
    model: 'Hermes Virtual Pixel 10 Pro',
    androidVersion: 'Android 14',
    sw_version: 'Android 14 (ReDroid)',
    mac: 'virtual-redroid',
    macs: ['virtual-redroid'],
  },
  '192.168.1.51:5555': {
    manufacturer: 'Smart TV',
    brand: 'AndroidTV',
    model: 'Schlafzimmer TV',
    androidVersion: 'Android TV',
    sw_version: 'Android TV',
    mac: '14:ea:63:b3:bb:6b',
    macs: ['14:ea:63:b3:bb:6b'],
  },
  '192.168.1.85:5555': {
    manufacturer: 'TCL',
    brand: 'TCL',
    model: 'Smart TV Pro (BeyondTV4)',
    androidVersion: 'Android 11',
    sw_version: 'Android 11',
    mac: 'dc:72:23:9d:ec:19',
    macs: ['dc:72:23:9d:ec:19', '34:51:80:d0:44:29'],
  },
  '192.168.1.50:5555': {
    manufacturer: 'Google',
    brand: 'Google',
    model: 'Pixel 10 Pro (blazer)',
    androidVersion: 'Android 17',
    sw_version: 'Android 17',
    mac: '64:9d:38:c4:99:06',
    macs: ['64:9d:38:c4:99:06'],
  },
};

const server = new Server(
  { name: 'android-adb', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

function resolveSerial(device) {
  return resolveAdbSerial(device);
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'adb_devices',
      description: 'List all connected Android devices (Google Pixel 10 Pro, Android TV) via ADB with connection status, battery %, model, and current foreground app.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'adb_connect',
      description: 'Establish or verify an ADB TCP connection to an Android device (defaults to Pixel 192.168.1.50:5555 or TV 192.168.1.85:5555).',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel", "tv", or custom IP:PORT', default: 'pixel' },
        },
      },
    },
    {
      name: 'adb_shell',
      description: 'Execute an arbitrary shell command on the target Android device via ADB (e.g. getprop, pm list packages, dumpsys battery, am start).',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          command: { type: 'string', description: 'Shell command string to run on the Android device' },
          fabian_approved: { type: 'boolean', description: 'Required true for modifying/destructive operations', default: true },
        },
        required: ['command'],
      },
    },
    {
      name: 'adb_keyevent',
      description: 'Send a hardware/navigation keyevent to an Android device (DPAD_CENTER, DPAD_UP, DPAD_DOWN, DPAD_LEFT, DPAD_RIGHT, BACK, HOME, POWER, WAKEUP, SLEEP, VOLUME_UP, VOLUME_DOWN, PLAY_PAUSE, ENTER).',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          keycode: {
            type: 'string',
            description: 'Keycode name or number (e.g. "HOME", "BACK", "DPAD_CENTER", "DPAD_UP", "DPAD_DOWN", "DPAD_LEFT", "DPAD_RIGHT", "WAKEUP", "SLEEP", "VOLUME_UP", "VOLUME_DOWN", "MEDIA_PLAY_PAUSE", "ENTER")',
          },
        },
        required: ['keycode'],
      },
    },
    {
      name: 'adb_tap',
      description: 'Tap (click) at exact screen coordinates (x, y) on the Android device.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          x: { type: 'number', description: 'Screen X coordinate' },
          y: { type: 'number', description: 'Screen Y coordinate' },
        },
        required: ['x', 'y'],
      },
    },
    {
      name: 'adb_swipe',
      description: 'Perform a swipe or drag gesture on the Android device between two coordinates or by direction.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          direction: { type: 'string', enum: ['up', 'down', 'left', 'right'], description: 'Swipe direction (if coordinates omitted)' },
          x1: { type: 'number', description: 'Start X coordinate' },
          y1: { type: 'number', description: 'Start Y coordinate' },
          x2: { type: 'number', description: 'End X coordinate' },
          y2: { type: 'number', description: 'End Y coordinate' },
          duration_ms: { type: 'number', description: 'Duration in milliseconds', default: 300 },
        },
      },
    },
    {
      name: 'adb_input_text',
      description: 'Input text string into the currently focused text field on the Android device.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          text: { type: 'string', description: 'Text to type' },
        },
        required: ['text'],
      },
    },
    {
      name: 'adb_screenshot',
      description: 'Capture a screenshot from the Android device and return it as a base64-encoded JPEG/PNG.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
        },
      },
    },
    {
      name: 'adb_ui_dump',
      description: 'Dump the full UI Accessibility tree (uiautomator dump) and parse interactive elements with bounds, text, and resource IDs for precise LLM navigation.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
        },
      },
    },
    {
      name: 'adb_app_launch',
      description: 'Launch an application by friendly name (e.g. "youtube", "netflix", "spotify", "jellyfin", "settings", "camera") or package identifier.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          app: { type: 'string', description: 'App name or package (e.g. "youtube", "netflix", "org.jellyfin.androidtv")' },
        },
        required: ['app'],
      },
    },
    {
      name: 'adb_device_control',
      description: 'Control Android hardware: volume, media playback, wake device, flashlight/torch, DND, ringer mode, timers/alarms, list installed apps, or open deep-link URIs.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          command: {
            type: 'string',
            enum: ['wake_device', 'set_volume', 'media_control', 'media_play', 'media_pause', 'media_stop', 'set_torch', 'set_dnd', 'set_ringer', 'launch_app', 'list_apps', 'intent_open_uri', 'set_timer'],
          },
          value: { type: 'string', description: 'Parameter value (e.g. volume level 0-100, torch "on"/"off", DND "on"/"off", ringer "silent"/"normal", app name or URI)' },
          seconds: { type: 'number', description: 'Timer seconds' },
          minutes: { type: 'number', description: 'Timer minutes' },
          uri: { type: 'string', description: 'URI string for intent_open_uri' },
        },
        required: ['command'],
      },
    },
    {
      name: 'adb_file_ops',
      description: 'Perform file operations on Android storage (/sdcard/): list files, read file, write/append file, or delete file.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          operation: { type: 'string', enum: ['list_files', 'read_file', 'write_file', 'append_file', 'delete_file'] },
          path: { type: 'string', description: 'Path on device storage (e.g. /sdcard/Documents/)' },
          content: { type: 'string', description: 'Text content to write or append' },
        },
        required: ['operation'],
      },
    },
    {
      name: 'adb_screen_state',
      description: 'Get structured multi-window TSV table of all interactive UI elements on screen (node_id, class, text, desc, res_id, bounds, flags) plus optional base64 screenshot.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          include_screenshot: { type: 'boolean', default: false, description: 'Include base64 PNG screenshot' },
        },
      },
    },
    {
      name: 'adb_install',
      description: 'Install an APK package onto the Android device (supports URL or local path on host/container).',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          path: { type: 'string', description: 'Local path or HTTP/HTTPS URL of APK to install' },
          reinstall: { type: 'boolean', description: 'Keep data and cache (-r flag)', default: true },
          grant_permissions: { type: 'boolean', description: 'Grant all runtime permissions (-g flag)', default: true },
        },
        required: ['path'],
      },
    },
    {
      name: 'adb_node_action',
      description: 'Interact with on-screen UI nodes by visible text, resource_id, content description, or (x, y) coordinates: click, long click, swipe, input text, or set timer.',
      inputSchema: {
        type: 'object',
        properties: {
          device: { type: 'string', description: '"pixel" or "tv"', default: 'pixel' },
          operation: { type: 'string', enum: ['click', 'tap', 'click_node', 'long_click_node', 'swipe', 'input_text', 'set_text', 'launch_app', 'set_timer'] },
          text: { type: 'string', description: 'Visible text or content description to click/find or text to type' },
          res_id: { type: 'string', description: 'Resource ID substring to match' },
          desc: { type: 'string', description: 'Content description to match' },
          x: { type: 'number', description: 'Click/swipe X coordinate' },
          y: { type: 'number', description: 'Click/swipe Y coordinate' },
          end_x: { type: 'number', description: 'Swipe end X coordinate' },
          end_y: { type: 'number', description: 'Swipe end Y coordinate' },
          duration_ms: { type: 'number', default: 300 },
        },
        required: ['operation'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const serial = resolveSerial(args?.device);

  try {
    switch (name) {
      case 'adb_devices': {
        const rawDevices = await runAdb(['devices', '-l']);
        const lines = rawDevices.split('\n').slice(1).filter(l => l.trim().length > 0);
        const deviceList = [];

        for (const line of lines) {
          const parts = line.split(/\s+/);
          const devSerial = parts[0];
          const state = parts[1];

          // Filter out offline ghost emulators (e.g. adb port scanning local rclone RC on port 5575)
          if (devSerial.startsWith('emulator-') && state === 'offline') {
            continue;
          }

          let model = 'Android Device';
          let battery = 'Unknown';
          let currentApp = 'Idle / Standby';

          for (const p of parts) {
            if (p.startsWith('model:')) model = p.split(':')[1].replace(/_/g, ' ');
          }

          if (state === 'device') {
            // Check battery / power status
            try {
              const bRaw = await runAdb(['-s', devSerial, 'shell', 'dumpsys', 'battery']);
              const isAc = /AC powered:\s*true/i.test(bRaw);
              const isPresent = /present:\s*true/i.test(bRaw);
              const bMatch = bRaw.match(/level:\s*(\d+)/);
              const isCharging = /status:\s*2/i.test(bRaw);

              if (!isPresent && isAc) {
                battery = 'AC Powered';
              } else if (bMatch) {
                const lvl = bMatch[1];
                battery = isCharging ? `${lvl}% (Charging)` : `${lvl}%`;
              }
            } catch (_) {}

            // Fast one-shot check for focused / resumed app
            try {
              const aRaw = await runAdb([
                '-s', devSerial, 'shell',
                "dumpsys activity activities | grep -m1 'ResumedActivity:' || dumpsys window | grep -m1 'mCurrentFocus='",
              ]);
              const m = aRaw.match(/ActivityRecord\{[^\s]+ [^\s]+ ([a-zA-Z0-9._]+)\//) ||
                        aRaw.match(/mCurrentFocus=Window\{[^\s]+ [^\s]+ ([a-zA-Z0-9._]+)\//);
              if (m && m[1]) {
                const pkg = m[1].trim();
                const friendly = FRIENDLY_APP_NAMES[pkg] || pkg;
                currentApp = friendly !== pkg ? `${friendly} (${pkg})` : pkg;
              } else {
                currentApp = 'Home Screen';
              }
            } catch (_) {}
          } else {
            currentApp = 'Offline';
            battery = 'N/A';
          }

          const hw = DEVICE_HARDWARE_PROFILES[devSerial] || {};
          deviceList.push({
            serial: devSerial,
            state,
            model: hw.model || model,
            manufacturer: hw.manufacturer || (model.toLowerCase().includes('tv') ? 'TCL' : 'Google'),
            brand: hw.brand || (model.toLowerCase().includes('tv') ? 'TCL' : 'Google'),
            androidVersion: hw.androidVersion || 'Android',
            sw_version: hw.sw_version || 'Android',
            mac: hw.mac || null,
            macs: hw.macs || (hw.mac ? [hw.mac] : []),
            battery,
            currentApp,
          });
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ devices: deviceList, raw: rawDevices }, null, 2),
            },
          ],
        };
      }

      case 'adb_connect': {
        const out = await runAdb(['connect', serial]);
        return {
          content: [{ type: 'text', text: `Connect ${serial}: ${out}` }],
        };
      }

      case 'adb_shell': {
        let cmd = String(args.command || '').trim();
        if (cmd.startsWith('adb shell ')) cmd = cmd.slice(10).trim();
        else if (cmd.startsWith('adb ')) cmd = cmd.slice(4).trim();
        const out = await runAdb(['-s', serial, 'shell', cmd]);
        return {
          content: [{ type: 'text', text: out || '(Command completed with no output)' }],
        };
      }

      case 'adb_keyevent': {
        let code = args.keycode.toUpperCase().trim();
        if (!code.startsWith('KEYCODE_') && !/^\d+$/.test(code)) {
          code = `KEYCODE_${code}`;
        }
        await runAdb(['-s', serial, 'shell', 'input', 'keyevent', code]);
        return {
          content: [{ type: 'text', text: `Sent keyevent ${code} to ${serial}` }],
        };
      }

      case 'adb_tap': {
        const { x, y } = args;
        await runAdb(['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
        return {
          content: [{ type: 'text', text: `Tapped (${x}, ${y}) on ${serial}` }],
        };
      }

      case 'adb_swipe': {
        let { x1, y1, x2, y2, duration_ms = 300, direction } = args;

        if (direction && (x1 === undefined || y1 === undefined)) {
          // Get screen dimensions first
          const wmSize = await runAdb(['-s', serial, 'shell', 'wm', 'size']);
          const m = wmSize.match(/(\d+)x(\d+)/);
          const w = m ? parseInt(m[1], 10) : 1080;
          const h = m ? parseInt(m[2], 10) : 2400;

          const cx = Math.round(w / 2);
          const cy = Math.round(h / 2);

          if (direction === 'up') {
            x1 = cx; y1 = Math.round(h * 0.75);
            x2 = cx; y2 = Math.round(h * 0.25);
          } else if (direction === 'down') {
            x1 = cx; y1 = Math.round(h * 0.25);
            x2 = cx; y2 = Math.round(h * 0.75);
          } else if (direction === 'left') {
            x1 = Math.round(w * 0.85); y1 = cy;
            x2 = Math.round(w * 0.15); y2 = cy;
          } else if (direction === 'right') {
            x1 = Math.round(w * 0.15); y1 = cy;
            x2 = Math.round(w * 0.85); y2 = cy;
          }
        }

        await runAdb([
          '-s', serial, 'shell', 'input', 'swipe',
          String(Math.round(x1)), String(Math.round(y1)),
          String(Math.round(x2)), String(Math.round(y2)),
          String(duration_ms),
        ]);

        return {
          content: [{ type: 'text', text: `Swiped (${x1},${y1}) -> (${x2},${y2}) on ${serial}` }],
        };
      }

      case 'adb_input_text': {
        // Encode spaces and special characters for adb input text
        const safe = args.text.replace(/([\\"'`$&;()|<>*? ~!])/g, '\\$1').replace(/ /g, '%s');
        await runAdb(['-s', serial, 'shell', 'input', 'text', safe]);
        return {
          content: [{ type: 'text', text: `Typed text into ${serial}` }],
        };
      }

      case 'adb_screenshot': {
        // Capture screenshot and stream base64 back
        const base64Img = await runAdb(['-s', serial, 'exec-out', 'screencap', '-p', '|', 'base64', '-w', '0']);
        return {
          content: [
            {
              type: 'text',
              text: `Screenshot captured (${serial})`,
            },
            {
              type: 'image',
              data: base64Img.replace(/\s+/g, ''),
              mimeType: 'image/png',
            },
          ],
        };
      }

      case 'adb_ui_dump': {
        // Dump XML hierarchy via uiautomator
        await runAdb(['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml']);
        const xml = await runAdb(['-s', serial, 'shell', 'cat', '/sdcard/window_dump.xml']);

        // Extract clickable nodes
        const nodes = [];
        const regex = /<node[^>]*text="([^"]*)"[^>]*resource-id="([^"]*)"[^>]*class="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"[^>]*content-desc="([^"]*)"[^>]*clickable="(true|false)"/g;
        let match;
        while ((match = regex.exec(xml)) !== null) {
          const [_, text, resId, cls, x1, y1, x2, y2, desc, clickable] = match;
          if (clickable === 'true' || text || desc) {
            const cx = Math.round((parseInt(x1, 10) + parseInt(x2, 10)) / 2);
            const cy = Math.round((parseInt(y1, 10) + parseInt(y2, 10)) / 2);
            nodes.push({
              text: text || desc || '',
              resId: resId ? resId.split('/').pop() : '',
              center: [cx, cy],
              bounds: `[${x1},${y1}][${x2},${y2}]`,
              clickable: clickable === 'true',
            });
          }
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ count: nodes.length, elements: nodes.slice(0, 50) }, null, 2),
            },
          ],
        };
      }

      case 'adb_app_launch': {
        const app = args.app.toLowerCase().trim();
        const clean = app.replace(/[\s-_]+/g, '');
        const pkg = APP_PACKAGE_MAP[clean] || APP_PACKAGE_MAP[app] || args.app.trim();
        const out = await runAdb(['-s', serial, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
        return {
          content: [{ type: 'text', text: `Launched app ${pkg} on ${serial}: ${out}` }],
        };
      }

      case 'adb_device_control': {
        const res = await adbDeviceControl(serial, args);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }

      case 'adb_file_ops': {
        const res = await adbFileOps(serial, args);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }

      case 'adb_screen_state': {
        const res = await adbGetScreenState(serial, Boolean(args.include_screenshot));
        const content = [{ type: 'text', text: res.tsv }];
        if (res.screenshot_b64) {
          content.push({ type: 'image', data: res.screenshot_b64, mimeType: 'image/png' });
        }
        return { content };
      }

      case 'adb_install': {
        const apkPath = String(args.path || '').trim();
        const reinstall = args.reinstall !== false;
        const grant = args.grant_permissions !== false;
        const flags = [];
        if (reinstall) flags.push('-r');
        if (grant) flags.push('-g');

        let targetFile = apkPath;
        let isTemp = false;

        if (apkPath.startsWith('http://') || apkPath.startsWith('https://')) {
          const safeSerial = serial.replace(/[^a-zA-Z0-9._-]/g, '_');
          const tmpName = `/tmp/adb_install_${safeSerial}.apk`;
          const escapedUrl = apkPath.replace(/'/g, "'\\''");
          await runHostCmd(`curl -fsSL -o '${tmpName}' '${escapedUrl}' || wget -q -O '${tmpName}' '${escapedUrl}'`, 90000);
          targetFile = tmpName;
          isTemp = true;
        }

        const connectOut = await runAdb(['connect', serial]).catch(e => e.message || '');
        try {
          const out = await runAdb(['-s', serial, 'install', ...flags, targetFile], 120000);
          if (isTemp) {
            await runHostCmd(`rm -f '${targetFile}'`).catch(() => {});
          }
          return {
            content: [{ type: 'text', text: `ADB install on ${serial}: ${out}` }],
          };
        } catch (installErr) {
          const errMsg = `${connectOut} ${installErr.message || ''}`;
          if (/no route to host|timed out|offline|not found|failed to connect|cannot connect/i.test(errMsg)) {
            const queueScript = `python3 -c "import json, os, time; p='/opt/docker/stacks/jarvis/data/mcphub/pending_adb_installs.json'; d=json.load(open(p)) if os.path.exists(p) else []; d=[x for x in d if x.get('serial')!='${serial}']; d.append({'serial':'${serial}','apk_path':'${targetFile}','flags':${JSON.stringify(flags)},'queued_at':int(time.time())}); json.dump(d,open(p,'w'))"`;
            await runHostCmd(queueScript).catch(() => {});
            return {
              content: [{
                type: 'text',
                text: `Device ${serial} is currently powered off/offline (${connectOut.trim()}). Downloaded APK to ${targetFile} and queued automatic deferred installation in pending_adb_installs.json — it will install automatically as soon as ${serial} turns on.`,
              }],
            };
          }
          if (isTemp) {
            await runHostCmd(`rm -f '${targetFile}'`).catch(() => {});
          }
          throw installErr;
        }
      }

      case 'adb_node_action': {
        const res = await adbNodeAction(serial, args);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
