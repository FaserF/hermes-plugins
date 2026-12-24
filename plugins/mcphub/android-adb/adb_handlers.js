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
} from './adb_executor.js';
import { DEVICE_HARDWARE_PROFILES } from './adb_tools.js';

async function handleAdbDevices() {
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
    content: [{ type: 'text', text: JSON.stringify({ devices: deviceList, raw: rawDevices }, null, 2) }],
  };
}

async function handleAdbSwipe(serial, args) {
  let { x1, y1, x2, y2, duration_ms = 300, direction } = args;

  if (direction && (x1 === undefined || y1 === undefined)) {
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

async function handleAdbUiDump(serial) {
  await runAdb(['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml']);
  const xml = await runAdb(['-s', serial, 'shell', 'cat', '/sdcard/window_dump.xml']);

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
    content: [{ type: 'text', text: JSON.stringify({ count: nodes.length, elements: nodes.slice(0, 50) }, null, 2) }],
  };
}

async function handleAdbInstall(serial, args) {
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

export async function handleAdbToolCall(name, args) {
  const serial = resolveAdbSerial(args?.device);

  switch (name) {
    case 'adb_devices':
      return handleAdbDevices();

    case 'adb_connect': {
      const out = await runAdb(['connect', serial]);
      return { content: [{ type: 'text', text: `Connect ${serial}: ${out}` }] };
    }

    case 'adb_shell': {
      let cmd = String(args.command || '').trim();
      if (cmd.startsWith('adb shell ')) cmd = cmd.slice(10).trim();
      else if (cmd.startsWith('adb ')) cmd = cmd.slice(4).trim();
      const out = await runAdb(['-s', serial, 'shell', cmd]);
      return { content: [{ type: 'text', text: out || '(Command completed with no output)' }] };
    }

    case 'adb_keyevent': {
      let code = args.keycode.toUpperCase().trim();
      if (!code.startsWith('KEYCODE_') && !/^\d+$/.test(code)) {
        code = `KEYCODE_${code}`;
      }
      await runAdb(['-s', serial, 'shell', 'input', 'keyevent', code]);
      return { content: [{ type: 'text', text: `Sent keyevent ${code} to ${serial}` }] };
    }

    case 'adb_tap': {
      const { x, y } = args;
      await runAdb(['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
      return { content: [{ type: 'text', text: `Tapped (${x}, ${y}) on ${serial}` }] };
    }

    case 'adb_swipe':
      return handleAdbSwipe(serial, args);

    case 'adb_input_text': {
      const safe = args.text.replace(/([\\"'`$&;()|<>*? ~!])/g, '\\$1').replace(/ /g, '%s');
      await runAdb(['-s', serial, 'shell', 'input', 'text', safe]);
      return { content: [{ type: 'text', text: `Typed text into ${serial}` }] };
    }

    case 'adb_screenshot': {
      const base64Img = await runAdb(['-s', serial, 'exec-out', 'screencap', '-p', '|', 'base64', '-w', '0']);
      return {
        content: [
          { type: 'text', text: `Screenshot captured (${serial})` },
          { type: 'image', data: base64Img.replace(/\s+/g, ''), mimeType: 'image/png' },
        ],
      };
    }

    case 'adb_ui_dump':
      return handleAdbUiDump(serial);

    case 'adb_app_launch': {
      const app = args.app.toLowerCase().trim();
      const clean = app.replace(/[\s-_]+/g, '');
      const pkg = APP_PACKAGE_MAP[clean] || APP_PACKAGE_MAP[app] || args.app.trim();
      const out = await runAdb(['-s', serial, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
      return { content: [{ type: 'text', text: `Launched app ${pkg} on ${serial}: ${out}` }] };
    }

    case 'adb_device_control': {
      const res = await adbDeviceControl(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    case 'adb_file_ops': {
      const res = await adbFileOps(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    case 'adb_screen_state': {
      const res = await adbGetScreenState(serial, Boolean(args.include_screenshot));
      const content = [{ type: 'text', text: res.tsv }];
      if (res.screenshot_b64) {
        content.push({ type: 'image', data: res.screenshot_b64, mimeType: 'image/png' });
      }
      return { content };
    }

    case 'adb_install':
      return handleAdbInstall(serial, args);

    case 'adb_node_action': {
      const res = await adbNodeAction(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
