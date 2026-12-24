import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const KNOWN_ADB_DEVICES = {
  virtual: '127.0.0.1:5555',
  'virtual-pixel': '127.0.0.1:5555',
  'virtual-android': '127.0.0.1:5555',
  'google-hermes': '127.0.0.1:5555',
  redroid: '127.0.0.1:5555',
  pixel: '192.168.1.50:5555',
  'pixel-10-pro': '192.168.1.50:5555',
  smartphone: '192.168.1.50:5555',
  phone: '192.168.1.50:5555',
  tv: '192.168.1.85:5555',
  'android-tv': '192.168.1.85:5555',
  'smart-tv': '192.168.1.85:5555',
  'schlafzimmer-tv': '192.168.1.51:5555',
  schlafzimmer: '192.168.1.51:5555',
  'bedroom-tv': '192.168.1.51:5555',
  'wohnzimmer-tv': '192.168.1.85:5555',
  wohnzimmer: '192.168.1.85:5555',
};

export const APP_PACKAGE_MAP = {
  youtube: 'com.google.android.youtube.tv',
  smarttube: 'org.smarttube.stable',
  smarttubebeta: 'com.liskovsoft.smarttubetv.beta',
  netflix: 'com.netflix.ninja',
  prime: 'com.amazon.amazonvideo.livingroom',
  primevideo: 'com.amazon.amazonvideo.livingroom',
  disney: 'com.disney.disneyplus',
  disneyplus: 'com.disney.disneyplus',
  jellyfin: 'org.jellyfin.androidtv',
  jellyfin_mobile: 'org.jellyfin.mobile',
  emby: 'tv.emby.embyatv',
  plex: 'com.plexapp.android',
  plezy: 'com.edde746.plezy',
  moonfin: 'org.moonfin.androidtv',
  cloudstream: 'com.lagradost.cloudstream3',
  kodi: 'org.xbmc.kodi',
  crunchyroll: 'com.crunchyroll.crunchyroid',
  twitch: 'tv.twitch.android.app',
  ard: 'de.swr.avp.ard.tv',
  ardmediathek: 'de.swr.avp.ard.tv',
  zdf: 'com.zdf.android.mediathek',
  zdfmediathek: 'com.zdf.android.mediathek',
  joyn: 'de.prosiebensat1digital.seventv',
  bilibili: 'com.bstar.intl.tv',
  castreceiver: 'com.instantbits.cast.receiver',
  spotify: 'com.spotify.tv.android',
  spotify_mobile: 'com.spotify.music',
  ytmusic: 'app.revanced.android.apps.youtube.music',
  youtubemusic: 'app.revanced.android.apps.youtube.music',
  soundcloud: 'com.soundcloud.android',
  hermeslink: 'de.fabiseitz.hermeslink.tv',
  hermeslink_mobile: 'de.fabiseitz.hermeslink',
  settings: 'com.android.tv.settings',
  settings_mobile: 'com.android.settings',
  home: 'com.google.android.tvlauncher',
  filemanager: 'com.rs.explorer.filemanager',
  apkmirror: 'com.apkmirror.helper.prod',
  chrome: 'com.android.chrome',
  homeassistant: 'io.homeassistant.companion.android',
  telegram: 'org.telegram.messenger',
  whatsapp: 'com.whatsapp',
  kleinanzeigen: 'com.ebay.kleinanzeigen',
  claude: 'com.anthropic.claude',
  paseo: 'sh.paseo',
  keep: 'com.google.android.keep',
  googlehome: 'com.google.android.apps.chromecast.app',
};

export const FRIENDLY_APP_NAMES = {
  'com.google.android.youtube.tv': 'YouTube',
  'com.google.android.youtube': 'YouTube',
  'app.revanced.android.youtube': 'YouTube (ReVanced)',
  'org.smarttube.stable': 'SmartTube',
  'com.liskovsoft.smarttubetv.beta': 'SmartTube Beta',
  'app.revanced.android.apps.youtube.music': 'YouTube Music',
  'com.google.android.apps.youtube.music': 'YouTube Music',
  'com.netflix.ninja': 'Netflix',
  'com.amazon.amazonvideo.livingroom': 'Prime Video',
  'com.amazon.avod.thirdpartyclient': 'Prime Video',
  'org.jellyfin.androidtv': 'Jellyfin',
  'org.jellyfin.mobile': 'Jellyfin',
  'tv.emby.embyatv': 'Emby',
  'com.plexapp.android': 'Plex',
  'com.edde746.plezy': 'Plezy',
  'org.moonfin.androidtv': 'Moonfin',
  'com.lagradost.cloudstream3': 'Cloudstream',
  'org.xbmc.kodi': 'Kodi',
  'com.crunchyroll.crunchyroid': 'Crunchyroll',
  'tv.twitch.android.app': 'Twitch',
  'de.swr.avp.ard.tv': 'ARD Mediathek',
  'com.zdf.android.mediathek': 'ZDF Mediathek',
  'de.prosiebensat1digital.seventv': 'Joyn',
  'com.spotify.tv.android': 'Spotify',
  'com.spotify.music': 'Spotify',
  'com.soundcloud.android': 'SoundCloud',
  'com.disney.disneyplus': 'Disney+',
  'com.bstar.intl.tv': 'Bilibili',
  'com.instantbits.cast.receiver': 'Cast Receiver',
  'com.rs.explorer.filemanager': 'File Manager',
  'com.apkmirror.helper.prod': 'APKMirror',
  'de.fabiseitz.hermeslink.tv': 'Hermes Link',
  'de.fabiseitz.hermeslink': 'Hermes Link',
  'com.android.tv.settings': 'Settings',
  'com.android.settings': 'Settings',
  'com.google.android.tvlauncher': 'Home Screen',
  'com.google.android.apps.nexuslauncher': 'Home Screen',
  'com.android.chrome': 'Chrome',
  'io.homeassistant.companion.android': 'Home Assistant',
  'org.telegram.messenger': 'Telegram',
  'com.whatsapp': 'WhatsApp',
  'com.ebay.kleinanzeigen': 'Kleinanzeigen',
  'com.anthropic.claude': 'Claude',
  'sh.paseo': 'Paseo',
  'com.google.android.keep': 'Google Keep',
  'com.google.android.apps.chromecast.app': 'Google Home',
};

const SSH_HOST = process.env.ADB_HOST || '172.22.0.1';
const SSH_USER = process.env.ADB_SSH_USER || 'ubuntu';
const SSH_KEY = process.env.ADB_SSH_KEY || '/app/data/keys/id_ed25519';

export function resolveAdbSerial(deviceId) {
  if (!deviceId) return KNOWN_ADB_DEVICES.virtual;
  const s = String(deviceId).toLowerCase().trim();
  if (s.includes('virtual') || s.includes('redroid') || s.includes('hermes') || s === 'virtual-pixel') {
    return KNOWN_ADB_DEVICES.virtual;
  }
  if (s.includes('schlafzimmer') || s.includes('bedroom') || s.includes('51')) {
    return KNOWN_ADB_DEVICES['schlafzimmer-tv'];
  }
  if (s.includes('tv') || s.includes('wohnzimmer') || s.includes('85')) {
    return KNOWN_ADB_DEVICES.tv;
  }
  if (s.includes('pixel-10') || s.includes('physical') || s.includes('real') || s.includes('blazer')) {
    return KNOWN_ADB_DEVICES.pixel;
  }
  return KNOWN_ADB_DEVICES[s] || deviceId || KNOWN_ADB_DEVICES.virtual;
}

async function resolveLiveSerialArgs(args) {
  const idx = args.indexOf('-s');
  const connectIdx = args[0] === 'connect' ? 1 : -1;
  const target = idx >= 0 && args[idx + 1] ? args[idx + 1] : (connectIdx >= 0 ? args[connectIdx] : '');
  if (!target || !target.startsWith('192.168.1.50:')) return args;

  const resolveScript =
    'pix=$(adb devices 2>/dev/null | awk \'$1 ~ /^192\\.168\\.1\\.50:/ && $2 == "device" {print $1; exit}\'); ' +
    'if [ -z "$pix" ] && [ -s /tmp/adb_pixel_serial ]; then pix=$(cat /tmp/adb_pixel_serial 2>/dev/null); fi; ' +
    `echo "\${pix:-${target}}"`;
  try {
    const live = (await runHostCmd(resolveScript, 5000)).trim();
    if (live && live !== target) {
      const next = [...args];
      if (idx >= 0) next[idx + 1] = live;
      if (connectIdx >= 0) next[connectIdx] = live;
      return next;
    }
  } catch (_) {}
  return args;
}

export async function runAdb(args, timeoutMs = 25000) {
  const effectiveArgs = await resolveLiveSerialArgs(args);
  const idx = effectiveArgs.indexOf('-s');
  const serial = idx >= 0 && effectiveArgs[idx + 1] ? effectiveArgs[idx + 1] : '';

  const execOnce = async (adbArgs) => {
    if (process.env.USE_LOCAL_ADB === 'true') {
      try {
        const { stdout } = await execFileAsync('adb', adbArgs, { timeout: timeoutMs });
        return stdout.trim();
      } catch (err) {
        throw new Error(`ADB error: ${err.stderr || err.message}`);
      }
    }
    const sshArgs = [
      '-o', 'BatchMode=yes',
      '-o', 'StrictHostKeyChecking=accept-new',
      '-o', 'ConnectTimeout=5',
      '-o', 'ControlMaster=auto',
      '-o', 'ControlPath=/tmp/ssh-adb-%r@%h:%p',
      '-o', 'ControlPersist=300',
      '-i', SSH_KEY,
      `${SSH_USER}@${SSH_HOST}`,
      `adb ${adbArgs.map(a => `'${a.replace(/'/g, "'\\''")}'`).join(' ')}`,
    ];
    try {
      const { stdout } = await execFileAsync('ssh', sshArgs, { timeout: timeoutMs });
      return stdout.trim();
    } catch (err) {
      const msg = err.stderr || err.stdout || err.message;
      throw new Error(`ADB SSH error: ${msg}`);
    }
  };

  try {
    return await execOnce(effectiveArgs);
  } catch (err) {
    const errText = String(err.message || '');
    if (serial && serial.includes(':') && /not found|offline/i.test(errText)) {
      await execOnce(['disconnect', serial]).catch(() => {});
      await execOnce(['connect', serial]).catch(() => {});
      return await execOnce(effectiveArgs);
    }
    throw err;
  }
}

export async function runHostCmd(cmdStr, timeoutMs = 60000) {
  if (process.env.USE_LOCAL_ADB === 'true') {
    const { stdout } = await execFileAsync('sh', ['-c', cmdStr], { timeout: timeoutMs });
    return stdout.trim();
  }
  const sshArgs = [
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=5',
    '-o', 'ControlMaster=auto',
    '-o', 'ControlPath=/tmp/ssh-adb-%r@%h:%p',
    '-o', 'ControlPersist=300',
    '-i', SSH_KEY,
    `${SSH_USER}@${SSH_HOST}`,
    cmdStr,
  ];
  const { stdout } = await execFileAsync('ssh', sshArgs, { timeout: timeoutMs });
  return stdout.trim();
}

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

export async function tryAdbFirst(name, args, untrustedCaution = '') {
  const serial = resolveAdbSerial(args?.device_id);
  switch (name) {
    case 'mobile_get_status': {
      const res = await adbGetStatus(serial);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
    case 'android_get_screen_state': {
      const res = await adbGetScreenState(serial, Boolean(args.include_screenshot));
      const content = [{ type: 'text', text: untrustedCaution + res.tsv }];
      if (res.screenshot_b64) {
        content.push({ type: 'image', data: res.screenshot_b64, mimeType: 'image/png' });
      }
      return { content };
    }
    case 'android_node_action': {
      const res = await adbNodeAction(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
    case 'mobile_ui_automate': {
      const res = await adbNodeAction(serial, {
        operation: args.operation,
        x: args.x,
        y: args.y,
        end_x: args.end_x,
        end_y: args.end_y,
        direction: args.direction,
        text: args.text,
        input_text: args.text,
        duration_ms: args.duration_ms,
      });
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
    case 'mobile_device_control': {
      const res = await adbDeviceControl(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
    case 'android_file_ops': {
      const res = await adbFileOps(serial, args);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
    case 'android_adb_shell': {
      const out = await runAdb(['-s', serial, 'shell', args.command]);
      return { content: [{ type: 'text', text: out || '(Command completed with no output)' }] };
    }
    default:
      return null;
  }
}
