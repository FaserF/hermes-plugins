import { resolveAdbSerial, runAdb } from './adb_transport.js';
import {
  adbDeviceControl,
  adbFileOps,
  adbGetScreenState,
  adbGetStatus,
  adbNodeAction,
} from './adb_actions.js';

export { KNOWN_ADB_DEVICES, APP_PACKAGE_MAP, FRIENDLY_APP_NAMES } from './adb_constants.js';
export { resolveAdbSerial, runAdb, runHostCmd } from './adb_transport.js';
export {
  adbGetStatus,
  adbGetScreenState,
  adbNodeAction,
  adbDeviceControl,
  adbFileOps,
} from './adb_actions.js';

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
