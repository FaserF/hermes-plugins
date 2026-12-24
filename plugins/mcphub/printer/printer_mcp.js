import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs/promises';
import {
  checkTcpPort,
  getPrinterPowerState,
  setPrinterPowerState,
  executeIpp,
  executePrintJob,
  parseIppAttributes,
} from './printer_helpers.js';
import {
  getScannerStatus,
  executeEsclScan,
  uploadToPaperless,
} from './printer_scan.js';

const PRINTER_HOST = process.env.PRINTER_HOST || '192.168.1.26';
const PRINTER_PORT = Number(process.env.PRINTER_PORT || '631');
const PRINTER_ESCL_PORT = Number(process.env.PRINTER_ESCL_PORT || '8080');
const PRINTER_PATH = process.env.PRINTER_PATH || '/ipp/print';
const PRINTER_NAME = process.env.PRINTER_NAME || 'HP LaserJet MFP M426fdw';
const PRINTER_UUID = process.env.PRINTER_UUID || '50484238-4b32-4e36-3646-40b03425836a';
const PRINTER_SERIAL = process.env.PRINTER_SERIAL || 'PHB8K2N66F';
const HA_MCP_URL = process.env.HA_MCP_URL;
if (!HA_MCP_URL) {
  throw new Error('HA_MCP_URL environment variable is missing.');
}
const HA_SWITCH_ENTITY = process.env.HA_SWITCH_ENTITY || 'switch.schlafzimmer_schreibtisch_drucker';
const KNOWN_MAC = process.env.PRINTER_MAC || 'a8:6b:ad:4d:3c:ed';

async function ensurePrinterOnline(timeoutSec = 45, checkPort = PRINTER_PORT) {
  const power = await getPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY);
  if (power !== 'on') {
    await setPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY, true);
  }
  const start = Date.now();
  const maxWait = timeoutSec * 1000;
  while (Date.now() - start < maxWait) {
    const tcp = await checkTcpPort(PRINTER_HOST, checkPort, 1500);
    if (tcp.reachable) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

const server = new Server(
  { name: 'printer', version: '1.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'printer_status',
        description:
          'Query HP LaserJet MFP M426fdw status via IPP. Returns detailed state, ink/toner markers, uptime, counters, error flags (paper empty, paper jam, cover open, ADF loaded), and device info. If powered off, returns graceful offline payload.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'printer_power_status',
        description: 'Get the power switch state (switch.schlafzimmer_schreibtisch_drucker) in Home Assistant and check network port 631 connectivity.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'printer_power_on',
        description: 'Turn ON the printer power switch (switch.schlafzimmer_schreibtisch_drucker) via Home Assistant and optionally wait until IPP port 631 is responsive.',
        inputSchema: {
          type: 'object',
          properties: {
            wait_for_online: { type: 'boolean', description: 'Whether to wait until printer boots and port 631 is open (default: true)' },
            timeout_sec: { type: 'number', description: 'Max seconds to wait for printer boot (default: 40)' },
          },
        },
      },
      {
        name: 'printer_power_off',
        description: 'Turn OFF the printer power switch (switch.schlafzimmer_schreibtisch_drucker) via Home Assistant.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'printer_print',
        description: 'Directly print a document, PDF, shipping label, or image via hardware IPP Print-Job.',
        inputSchema: {
          type: 'object',
          properties: {
            file_path: { type: 'string', description: 'Local path of file to print (e.g. /tmp/label.pdf)' },
            url: { type: 'string', description: 'Public/internal HTTP(S) URL of document to download and print' },
            base64_data: { type: 'string', description: 'Base64 encoded file content to print' },
            job_name: { type: 'string', description: 'Title of the print job (default: Hermes Document)' },
            format: {
              type: 'string',
              enum: ['application/pdf', 'image/jpeg', 'image/png', 'application/postscript'],
              description: 'MIME type of document (default: application/pdf)',
            },
            copies: { type: 'number', description: 'Number of copies (default: 1)' },
            duplex: { type: 'boolean', description: 'Whether to print two-sided (default: false)' },
          },
        },
      },
      {
        name: 'printer_scan',
        description: 'Initiate an eSCL (Apple AirScan) document scan from flatbed (Platen) or feeder (ADF) and optionally ingest directly into Paperless-ngx.',
        inputSchema: {
          type: 'object',
          properties: {
            source: { type: 'string', enum: ['Platen', 'Feeder'], description: 'Scan input source: Platen (glass) or Feeder (ADF)' },
            color_mode: { type: 'string', enum: ['RGB24', 'Grayscale8'], description: 'Color mode (default: RGB24)' },
            resolution: { type: 'number', enum: [200, 300], description: 'Scan DPI resolution (default: 300)' },
            duplex: { type: 'boolean', description: 'Whether to scan duplex from ADF feeder (default: false)' },
            upload_to_paperless: { type: 'boolean', description: 'Automatically upload scan to Paperless-ngx intake (default: true)' },
            filename: { type: 'string', description: 'Custom filename for output (e.g. Rechnung.pdf)' },
            title: { type: 'string', description: 'Paperless document title metadata' },
          },
        },
      },
      {
        name: 'printer_scanner_status',
        description: 'Query eSCL scanner status (idle/busy) and whether documents are loaded in the ADF feeder.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'printer_get_jobs',
        description: 'Get list of active or completed print jobs from the IPP printer spooler.',
        inputSchema: {
          type: 'object',
          properties: {
            which_jobs: { type: 'string', enum: ['not-completed', 'completed', 'all'], description: 'Filter print jobs' },
          },
        },
      },
      {
        name: 'printer_cancel_job',
        description: 'Cancel a print job on the IPP printer queue by job ID.',
        inputSchema: {
          type: 'object',
          properties: { job_id: { type: 'number', description: 'The numeric ID of the job to cancel' } },
          required: ['job_id'],
        },
      },
      {
        name: 'printer_info',
        description: 'Get hardware specifications, network endpoints, and AirPrint configuration URLs.',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  if (name === 'printer_power_status') {
    const power = await getPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY);
    const tcp = await checkTcpPort(PRINTER_HOST, PRINTER_PORT, 1200);
    return {
      content: [{ type: 'text', text: JSON.stringify({ power_switch: power, tcp_reachable: tcp.reachable, online: tcp.reachable, host: PRINTER_HOST, port: PRINTER_PORT }) }],
    };
  }

  if (name === 'printer_power_on') {
    const shouldWait = args.wait_for_online !== false;
    const timeoutSec = Number(args.timeout_sec) || 40;
    await setPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY, true);

    if (!shouldWait) {
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, power_switch: 'on', waited: false }) }] };
    }

    const start = Date.now();
    let online = false;
    while ((Date.now() - start) < timeoutSec * 1000) {
      await new Promise((r) => setTimeout(r, 2000));
      const tcp = await checkTcpPort(PRINTER_HOST, PRINTER_PORT, 1000);
      if (tcp.reachable) {
        online = true;
        break;
      }
    }
    const elapsed = Math.round((Date.now() - start) / 1000);
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          success: true,
          power_switch: 'on',
          online,
          boot_elapsed_seconds: elapsed,
          message: online ? `Printer booted and online after ${elapsed}s` : `Printer switch turned ON, but port 631 did not respond within ${timeoutSec}s`,
        }),
      }],
    };
  }

  if (name === 'printer_power_off') {
    await setPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY, false);
    return { content: [{ type: 'text', text: JSON.stringify({ success: true, power_switch: 'off', message: 'Printer power switch turned OFF' }) }] };
  }

  if (name === 'printer_scanner_status') {
    const scanStatus = await getScannerStatus(PRINTER_HOST, PRINTER_ESCL_PORT, 2000);
    return { content: [{ type: 'text', text: JSON.stringify(scanStatus) }] };
  }

  if (name === 'printer_status') {
    const power = await getPrinterPowerState(HA_MCP_URL, HA_SWITCH_ENTITY);
    const offlinePayload = {
      online: false,
      power: power === 'on' ? 'on' : 'off',
      state: 'offline',
      state_message: power === 'off' ? 'Printer power switch is OFF' : 'Printer unreachable on network',
      state_reasons: ['offline', power === 'off' ? 'powered-off' : 'unreachable'],
      name: PRINTER_NAME,
      manufacturer: 'Hewlett-Packard',
      model: 'HP LaserJet MFP M426fdw',
      serial: PRINTER_SERIAL,
      uuid: PRINTER_UUID,
      mac: KNOWN_MAC || null,
      markers: [],
      counters: {},
      flags: {
        media_empty: false,
        media_jam: false,
        cover_open: false,
        toner_low: false,
        toner_empty: false,
        adf_loaded: false,
        scanner_state: 'offline',
      },
    };

    if (power === 'off') {
      return { content: [{ type: 'text', text: JSON.stringify(offlinePayload) }] };
    }

    const tcp = await checkTcpPort(PRINTER_HOST, PRINTER_PORT, 1200);
    if (!tcp.reachable) {
      return { content: [{ type: 'text', text: JSON.stringify(offlinePayload) }] };
    }

    try {
      const [res, scanStatus] = await Promise.all([
        executeIpp(PRINTER_HOST, PRINTER_PORT, PRINTER_PATH, 'Get-Printer-Attributes', null),
        getScannerStatus(PRINTER_HOST, PRINTER_ESCL_PORT, 1000).catch(() => null),
      ]);
      const parsed = parseIppAttributes(res, {
        defaultName: PRINTER_NAME,
        defaultSerial: PRINTER_SERIAL,
        defaultUuid: PRINTER_UUID,
        knownMac: KNOWN_MAC,
        host: PRINTER_HOST,
        port: PRINTER_PORT,
        scanStatus,
      });
      return { content: [{ type: 'text', text: JSON.stringify(parsed) }] };
    } catch {
      return { content: [{ type: 'text', text: JSON.stringify(offlinePayload) }] };
    }
  }

  if (name === 'printer_print') {
    const isReady = await ensurePrinterOnline(45, PRINTER_PORT);
    if (!isReady) {
      throw new Error(`Printer did not come online on port ${PRINTER_PORT} within 45 seconds after powering on.`);
    }

    let buf;
    let format = args.format || 'application/pdf';
    if (args.base64_data) {
      buf = Buffer.from(args.base64_data, 'base64');
    } else if (args.file_path) {
      buf = await fs.readFile(args.file_path);
    } else if (args.url) {
      const resp = await fetch(args.url);
      if (!resp.ok) throw new Error(`Failed to download document from URL: HTTP ${resp.status}`);
      buf = Buffer.from(await resp.arrayBuffer());
      const cType = resp.headers.get('content-type');
      if (cType && !args.format) {
        if (cType.includes('pdf')) format = 'application/pdf';
        else if (cType.includes('jpeg')) format = 'image/jpeg';
        else if (cType.includes('png')) format = 'image/png';
      }
    } else {
      throw new Error('printer_print requires one of: file_path, url, or base64_data');
    }

    const printRes = await executePrintJob(PRINTER_HOST, PRINTER_PORT, PRINTER_PATH, buf, {
      jobName: args.job_name || 'Hermes Document',
      format,
      copies: args.copies || 1,
      duplex: Boolean(args.duplex),
    });

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          success: true,
          job_id: printRes.job_id,
          job_state: printRes.job_state,
          bytes: buf.length,
          format,
          message: `Print job ${printRes.job_id} sent successfully to HP LaserJet MFP M426fdw`,
        }),
      }],
    };
  }

  if (name === 'printer_scan') {
    const isReady = await ensurePrinterOnline(45, PRINTER_ESCL_PORT);
    if (!isReady) {
      throw new Error(`Printer scanner did not come online on eSCL port ${PRINTER_ESCL_PORT} within 45 seconds after powering on.`);
    }

    const scanRes = await executeEsclScan({
      host: PRINTER_HOST,
      port: PRINTER_ESCL_PORT,
      source: args.source || 'Platen',
      colorMode: args.color_mode || 'RGB24',
      resolution: args.resolution || 300,
      duplex: Boolean(args.duplex),
    });

    let paperlessRes = null;
    const shouldUpload = args.upload_to_paperless !== false;
    const ext = scanRes.format === 'application/pdf' ? 'pdf' : 'jpg';
    const filename = args.filename || `Scan_${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`;

    if (shouldUpload) {
      paperlessRes = await uploadToPaperless({
        buffer: scanRes.buffer,
        filename,
        title: args.title || `Scan ${new Date().toLocaleDateString('de-DE')}`,
      });
    }

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          success: true,
          source: args.source || 'Platen',
          format: scanRes.format,
          bytes: scanRes.byteLength,
          filename,
          paperless: paperlessRes,
          message: paperlessRes?.success
            ? `Document scanned successfully and forwarded to Paperless-ngx (${filename}, ${Math.round(scanRes.byteLength / 1024)} KB)`
            : `Document scanned successfully (${filename}, ${Math.round(scanRes.byteLength / 1024)} KB)`,
        }),
      }],
    };
  }

  if (name === 'printer_get_jobs') {
    const which = args.which_jobs || 'not-completed';
    try {
      const msg = { 'operation-attributes-tag': { 'requesting-user-name': 'HomeAssistant', 'which-jobs': which } };
      const res = await executeIpp(PRINTER_HOST, PRINTER_PORT, PRINTER_PATH, 'Get-Jobs', msg);
      const jobsRaw = res?.['job-attributes-tag'] || [];
      const jobsArr = Array.isArray(jobsRaw) ? jobsRaw : (jobsRaw && typeof jobsRaw === 'object' && Object.keys(jobsRaw).length > 0 ? [jobsRaw] : []);
      const jobsList = jobsArr.map((j) => ({
        id: j['job-id'],
        state: j['job-state'],
        name: j['job-name'] || '',
        user: j['job-originating-user-name'] || '',
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ online: true, which_jobs: which, jobs: jobsList }) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: JSON.stringify({ online: false, error: err.message, jobs: [] }) }] };
    }
  }

  if (name === 'printer_cancel_job') {
    const jobId = Number(args.job_id);
    if (!jobId) throw new Error('Valid numeric job_id is required');
    try {
      const msg = { 'operation-attributes-tag': { 'requesting-user-name': 'HomeAssistant', 'job-id': jobId } };
      await executeIpp(PRINTER_HOST, PRINTER_PORT, PRINTER_PATH, 'Cancel-Job', msg);
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, job_id: jobId, message: `Job ${jobId} cancelled` }) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: JSON.stringify({ success: false, job_id: jobId, error: err.message }) }] };
    }
  }

  if (name === 'printer_info') {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          name: PRINTER_NAME,
          manufacturer: 'Hewlett-Packard',
          model: 'HP LaserJet MFP M426fdw',
          serial: PRINTER_SERIAL,
          host: PRINTER_HOST,
          port: PRINTER_PORT,
          escl_port: PRINTER_ESCL_PORT,
          uuid: PRINTER_UUID,
          mac: KNOWN_MAC || null,
          power_switch_entity: HA_SWITCH_ENTITY,
          configuration_url: `http://${PRINTER_HOST}:631/hp/device/info_config_AirPrint.html?tab=Networking&menu=AirPrintStatus`,
        }),
      }],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal printer MCP server error:', err);
  process.exit(1);
});
