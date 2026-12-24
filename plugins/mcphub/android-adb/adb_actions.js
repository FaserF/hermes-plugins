import { APP_PACKAGE_MAP, FRIENDLY_APP_NAMES } from './adb_constants.js';
import { runAdb } from './adb_transport.js';

export async function adbGetStatus(serial) {
  const cmd = (
    "dumpsys battery; echo '===WAKE==='; dumpsys power | grep -m1 'mWakefulness='; " +
    "echo '===APP==='; dumpsys activity activities | grep -m1 'ResumedActivity:' || dumpsys window | grep -m1 'mCurrentFocus='; " +
    "echo '===DND==='; settings get global zen_mode; echo '===RINGER==='; settings get system mode_ringer"
  );
  const out = await runAdb(['-s', serial, 'shell', cmd]);
  const sections = out.split(/===[A-Z]+===/);

  const bRaw = sections[0] || '';
  const isAc = /AC powered:\s*true/i.test(bRaw);
  const isPresent = /present:\s*true/i.test(bRaw);
  const bMatch = bRaw.match(/level:\s*(\d+)/);
  const isCharging = /status:\s*2/i.test(bRaw);

  let battery = 'Unknown';
  if (!isPresent && isAc) battery = 'AC Powered';
  else if (bMatch) battery = isCharging ? `${bMatch[1]}% (Charging)` : `${bMatch[1]}%`;

  const wake = (sections[1] || '').trim();
  const screenOn = /mWakefulness=Awake/i.test(wake);

  const appRaw = (sections[2] || '').trim();
  const m = appRaw.match(/ActivityRecord\{[^\s]+ [^\s]+ ([a-zA-Z0-9._]+)\//) ||
            appRaw.match(/mCurrentFocus=Window\{[^\s]+ [^\s]+ ([a-zA-Z0-9._]+)\//);
  let currentApp = 'Home Screen';
  if (m && m[1]) {
    const pkg = m[1].trim();
    const friendly = FRIENDLY_APP_NAMES[pkg] || pkg;
    currentApp = friendly !== pkg ? `${friendly} (${pkg})` : pkg;
  }

  const dndRaw = (sections[3] || '').trim();
  const dndMode = dndRaw === '0' ? 'off' : (dndRaw === '1' ? 'priority' : 'dnd');

  const ringerRaw = (sections[4] || '').trim();
  const ringerMode = ringerRaw === '0' ? 'silent' : (ringerRaw === '1' ? 'vibrate' : 'normal');

  return {
    ok: true,
    via: 'adb_direct',
    device: serial,
    battery,
    is_charging: isCharging,
    screen_on: screenOn,
    current_app: currentApp,
    dnd_mode: dndMode,
    ringer_mode: ringerMode,
    timestamp: new Date().toISOString(),
  };
}

export async function adbGetScreenState(serial, includeScreenshot = false) {
  const xml = await runAdb(['-s', serial, 'shell', 'uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 && cat /sdcard/window_dump.xml']);

  const rows = ['node_id\tclass\ttext\tdesc\tres_id\tbounds\tclickable'];
  const nodeRegex = /<node\s+([^>]+)\/>/g;
  let nodeMatch;
  let index = 0;

  while ((nodeMatch = nodeRegex.exec(xml)) !== null) {
    const attrs = nodeMatch[1];
    const text = (attrs.match(/text="([^"]*)"/) || [])[1] || '';
    const resId = (attrs.match(/resource-id="([^"]*)"/) || [])[1] || '';
    const cls = (attrs.match(/class="([^"]*)"/) || [])[1] || '';
    const boundsMatch = attrs.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    const desc = (attrs.match(/content-desc="([^"]*)"/) || [])[1] || '';
    const clickable = (attrs.match(/clickable="(true|false)"/) || [])[1] || 'false';

    if (clickable === 'true' || text || desc) {
      index += 1;
      const simpleClass = cls.split('.').pop() || cls;
      const simpleId = resId ? resId.split('/').pop() : '';
      const boundsStr = boundsMatch ? `[${boundsMatch[1]},${boundsMatch[2]}][${boundsMatch[3]},${boundsMatch[4]}]` : '[]';
      rows.push(`node_${index}\t${simpleClass}\t${text.replace(/\t/g, ' ')}\t${desc.replace(/\t/g, ' ')}\t${simpleId}\t${boundsStr}\t${clickable}`);
    }
  }

  let screenshotB64 = null;
  if (includeScreenshot) {
    screenshotB64 = await runAdb(['-s', serial, 'exec-out', 'screencap', '-p', '|', 'base64', '-w', '0']);
    screenshotB64 = screenshotB64.replace(/\s+/g, '');
  }

  return {
    ok: true,
    via: 'adb_direct',
    tsv: rows.join('\n'),
    screenshot_b64: screenshotB64,
  };
}

export async function adbNodeAction(serial, args) {
  const op = String(args.operation || 'click').toLowerCase().trim();

  if (args.x !== undefined && args.y !== undefined && (op === 'click' || op === 'tap' || op === 'click_node')) {
    await runAdb(['-s', serial, 'shell', 'input', 'tap', String(Math.round(args.x)), String(Math.round(args.y))]);
    return { ok: true, via: 'adb_direct', action: 'tap', x: args.x, y: args.y };
  }

  if (op === 'click_node' || op === 'click' || op === 'tap') {
    const xml = await runAdb(['-s', serial, 'shell', 'uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 && cat /sdcard/window_dump.xml']);
    const query = String(args.text || args.res_id || args.desc || '').toLowerCase();

    const nodeRegex = /<node\s+([^>]+)\/>/g;
    let nodeMatch;
    while ((nodeMatch = nodeRegex.exec(xml)) !== null) {
      const attrs = nodeMatch[1];
      const text = (attrs.match(/text="([^"]*)"/) || [])[1] || '';
      const resId = (attrs.match(/resource-id="([^"]*)"/) || [])[1] || '';
      const desc = (attrs.match(/content-desc="([^"]*)"/) || [])[1] || '';
      const boundsMatch = attrs.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);

      if (
        boundsMatch &&
        ((text && text.toLowerCase().includes(query)) ||
         (resId && resId.toLowerCase().includes(query)) ||
         (desc && desc.toLowerCase().includes(query)))
      ) {
        const x1 = parseInt(boundsMatch[1], 10);
        const y1 = parseInt(boundsMatch[2], 10);
        const x2 = parseInt(boundsMatch[3], 10);
        const y2 = parseInt(boundsMatch[4], 10);
        const cx = Math.round((x1 + x2) / 2);
        const cy = Math.round((y1 + y2) / 2);
        await runAdb(['-s', serial, 'shell', 'input', 'tap', String(cx), String(cy)]);
        return { ok: true, via: 'adb_direct', action: 'tap_matched_node', matched: text || desc || resId, cx, cy };
      }
    }
  }

  if (op === 'long_click_node') {
    const x = args.x || 500;
    const y = args.y || 500;
    await runAdb(['-s', serial, 'shell', 'input', 'swipe', String(x), String(y), String(x), String(y), '1000']);
    return { ok: true, via: 'adb_direct', action: 'long_click', x, y };
  }

  if (op === 'swipe' || op === 'drag') {
    const x1 = args.x || 500;
    const y1 = args.y || 1200;
    const x2 = args.end_x || 500;
    const y2 = args.end_y || 400;
    const dur = args.duration_ms || 300;
    await runAdb(['-s', serial, 'shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(dur)]);
    return { ok: true, via: 'adb_direct', action: 'swipe', x1, y1, x2, y2 };
  }

  if (op === 'set_text' || op === 'input_text') {
    const text = String(args.input_text || args.text || '');
    const safe = text.replace(/([\\"'`$&;()|<>*? ~!])/g, '\\$1').replace(/ /g, '%s');
    await runAdb(['-s', serial, 'shell', 'input', 'text', safe]);
    return { ok: true, via: 'adb_direct', action: 'input_text', text };
  }

  if (op === 'launch_app' || op === 'open_app') {
    const raw = String(args.text || args.package_name || '').toLowerCase().replace(/[\s-_]+/g, '');
    const pkg = APP_PACKAGE_MAP[raw] || String(args.text || args.package_name || '').trim();
    await runAdb(['-s', serial, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
    return { ok: true, via: 'adb_direct', action: 'launch_app', package: pkg };
  }

  if (op.startsWith('media_')) {
    const sub = op.replace('media_', '').toUpperCase();
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', `KEYCODE_MEDIA_${sub}`]);
    return { ok: true, via: 'adb_direct', action: 'media', key: sub };
  }

  if (op === 'set_timer') {
    const sec = (args.minutes ? args.minutes * 60 : 0) + (args.seconds || 0) || 300;
    await runAdb(['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.SET_TIMER', '--ei', 'android.intent.extra.alarm.LENGTH', String(sec)]);
    return { ok: true, via: 'adb_direct', action: 'set_timer', seconds: sec };
  }

  throw new Error(`Unsupported ADB node action: ${op}`);
}

export async function adbDeviceControl(serial, args) {
  const cmd = String(args.command || '').trim();
  const val = String(args.value || '').trim();

  if (cmd === 'wake_device' || cmd === 'wake_sync') {
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
    return { ok: true, via: 'adb_direct', action: 'wake_device' };
  }

  if (cmd === 'set_volume') {
    const num = Math.min(100, Math.max(0, parseInt(val, 10) || 25));
    await runAdb(['-s', serial, 'shell', 'cmd', 'media_session', 'volume', '--stream', '3', '--set', String(num)]);
    return { ok: true, via: 'adb_direct', action: 'set_volume', level: num };
  }

  if (cmd === 'media_control' || cmd === 'media_play' || cmd === 'media_pause' || cmd === 'media_stop') {
    const key = cmd.replace('media_', '').toUpperCase() || val.toUpperCase() || 'PLAY_PAUSE';
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', `KEYCODE_MEDIA_${key}`]);
    return { ok: true, via: 'adb_direct', action: 'media_control', key };
  }

  if (cmd === 'set_torch') {
    const mode = val === 'on' || val === '1' || val === 'true' ? '1' : '0';
    await runAdb(['-s', serial, 'shell', 'cmd', 'flash', 'set-torch-mode', mode]);
    return { ok: true, via: 'adb_direct', action: 'set_torch', mode: mode === '1' };
  }

  if (cmd === 'set_dnd') {
    const zen = val === 'off' || val === '0' ? '0' : '1';
    await runAdb(['-s', serial, 'shell', 'settings', 'put', 'global', 'zen_mode', zen]);
    return { ok: true, via: 'adb_direct', action: 'set_dnd', mode: zen };
  }

  if (cmd === 'set_ringer') {
    const ringer = val === 'silent' ? '0' : (val === 'vibrate' ? '1' : '2');
    await runAdb(['-s', serial, 'shell', 'cmd', 'audio', 'set-ringer-mode', ringer]);
    return { ok: true, via: 'adb_direct', action: 'set_ringer', mode: ringer };
  }

  if (cmd === 'launch_app' || cmd === 'open_app') {
    const raw = String(val || '').toLowerCase().replace(/[\s-_]+/g, '');
    const pkg = APP_PACKAGE_MAP[raw] || String(val || '').trim();
    await runAdb(['-s', serial, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
    return { ok: true, via: 'adb_direct', action: 'launch_app', package: pkg };
  }

  if (cmd === 'list_apps') {
    const out = await runAdb(['-s', serial, 'shell', 'pm', 'list', 'packages', '-3']);
    const pkgs = out.split('\n').map(l => l.replace('package:', '').trim()).filter(Boolean);
    return { ok: true, via: 'adb_direct', count: pkgs.length, packages: pkgs };
  }

  if (cmd === 'intent_open_uri') {
    const uri = args.uri || val;
    await runAdb(['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', uri]);
    return { ok: true, via: 'adb_direct', action: 'intent_open_uri', uri };
  }

  if (cmd === 'set_timer') {
    const sec = (args.minutes ? args.minutes * 60 : 0) + (args.seconds || 0) || 300;
    await runAdb(['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.SET_TIMER', '--ei', 'android.intent.extra.alarm.LENGTH', String(sec)]);
    return { ok: true, via: 'adb_direct', action: 'set_timer', seconds: sec };
  }

  throw new Error(`Unsupported ADB device control command: ${cmd}`);
}

export async function adbFileOps(serial, args) {
  const op = String(args.operation || 'list_files');
  const path = String(args.path || '/sdcard/').trim();

  if (op === 'list_files' || op === 'list_locations') {
    const out = await runAdb(['-s', serial, 'shell', 'ls', '-la', path]);
    return { ok: true, via: 'adb_direct', path, listing: out };
  }

  if (op === 'read_file') {
    const out = await runAdb(['-s', serial, 'shell', 'cat', path]);
    return { ok: true, via: 'adb_direct', path, content: out };
  }

  if (op === 'write_file' || op === 'append_file') {
    const content = String(args.content || '');
    const red = op === 'append_file' ? '>>' : '>';
    const b64 = Buffer.from(content, 'utf-8').toString('base64');
    const safePath = path.replace(/'/g, "'\\''");
    await runAdb(['-s', serial, 'shell', `echo '${b64}' | base64 -d ${red} '${safePath}'`]);
    return { ok: true, via: 'adb_direct', path, written: content.length };
  }

  if (op === 'delete_file') {
    await runAdb(['-s', serial, 'shell', 'rm', '-f', path]);
    return { ok: true, via: 'adb_direct', path, deleted: true };
  }

  throw new Error(`Unsupported ADB file operation: ${op}`);
}
