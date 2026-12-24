import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { KNOWN_ADB_DEVICES } from './adb_constants.js';

const execFileAsync = promisify(execFile);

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
