export const DEVICE_HARDWARE_PROFILES = {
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

export const ADB_TOOLS = [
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
];
