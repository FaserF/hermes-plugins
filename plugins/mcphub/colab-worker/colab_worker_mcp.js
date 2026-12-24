import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const TOKENS_PATH = process.env.JULES_TOKENS_PATH || '/app/data/keys/jules_tokens.json';
const STATE_PATH  = process.env.COLAB_STATE_PATH || '/app/data/colab_cluster_state.json';

/**
 * Dynamically discovered and persisted cluster state.
 * No hardcoded limits or static assumptions.
 */
function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      return JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
    }
  } catch (err) {
    console.error('Failed to read colab cluster state:', err.message);
  }
  return { accounts: {}, lastProbe: 0 };
}

function saveState(state) {
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist colab cluster state:', err.message);
  }
}

function loadTokens() {
  try {
    if (fs.existsSync(TOKENS_PATH)) {
      return JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf-8'));
    }
  } catch (err) {
    console.error('Failed to read tokens file:', err.message);
  }
  return {};
}

/**
 * Probe live Headscale mesh nodes to identify which Colab GPUs are currently active,
 * what model they run, and their live load/in-flight requests.
 */
async function probeLiveFleet() {
  const liveColab = [];
  try {
    // 1. Query Headscale nodes via docker.sock
    const { stdout } = await execFileAsync('curl', [
      '-s', '--unix-socket', '/host/run/docker.sock',
      'http://localhost/containers/headscale/exec',
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({
        AttachStdout: true,
        Cmd: ['headscale', 'nodes', 'list', '-o', 'json']
      })
    ]);
    const execObj = JSON.parse(stdout || '{}');
    if (execObj.Id) {
      const { stdout: execOut } = await execFileAsync('curl', [
        '-s', '--unix-socket', '/host/run/docker.sock',
        '-H', 'Content-Type: application/json',
        '-d', '{"Detach":false,"Tty":false}',
        `http://localhost/exec/${execObj.Id}/start`
      ]);
      const jsonStart = execOut.indexOf('[');
      if (jsonStart !== -1) {
        const nodes = JSON.parse(execOut.slice(jsonStart));
        for (const n of nodes) {
          const name = (n.given_name || n.name || '').toLowerCase();
          if (!name.includes('colab')) continue;
          const ip = (n.ip_addresses || [])[0];
          if (n.online && ip) {
            let activeModel = null;
            let runningRequests = 0;
            try {
              const res = await fetch(`http://${ip}:8000/v1/models`, { signal: AbortSignal.timeout(2000) });
              if (res.ok) {
                const data = await res.json();
                activeModel = data.data?.[0]?.id || 'unknown';
              }
              const metricsRes = await fetch(`http://${ip}:8000/metrics`, { signal: AbortSignal.timeout(2000) });
              if (metricsRes.ok) {
                const txt = await metricsRes.text();
                const match = txt.match(/vllm:num_requests_running\{[^}]*\}\s+([0-9.]+)/);
                if (match) runningRequests = parseFloat(match[1]);
              }
            } catch {}

            liveColab.push({
              id: n.id,
              name: n.given_name || n.name,
              ip,
              lastSeen: n.last_seen,
              activeModel,
              runningRequests,
              estimatedGpu: activeModel?.includes('32B') ? 'A100 (80GB)' : 'L4 / T4'
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('Probe live fleet error:', err.message);
  }
  return liveColab;
}

async function runColabCli(args, envVars = {}) {
  const uvxPath = '/usr/bin/uvx';
  const fullArgs = ['--from', 'google-colab-cli', 'colab', ...args];
  try {
    const { stdout, stderr } = await execFileAsync(uvxPath, fullArgs, {
      env: { ...process.env, ...envVars },
      timeout: 300000
    });
    return { success: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      success: false,
      error: err.message,
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || '').trim()
    };
  }
}

/**
 * Dynamic Account & Hardware Matcher:
 * Evaluates live running nodes, in-flight requests, and available tokens.
 */
async function selectDynamicAccountAndGpu(preferredGpu = 'auto') {
  const tokens = loadTokens();
  const accounts = Object.keys(tokens);
  const liveNodes = await probeLiveFleet();

  // 1. Identify which GPUs are already engaged
  const busyGpuTypes = liveNodes.map(n => n.estimatedGpu);
  
  // 2. Select optimal GPU variant based on task & active load
  let targetGpu = preferredGpu;
  if (!targetGpu || targetGpu === 'auto') {
    // If an A100 is already active and free (0 running requests), reuse or select next free tier
    const idleA100 = liveNodes.find(n => n.estimatedGpu.includes('A100') && n.runningRequests === 0);
    if (idleA100) {
      targetGpu = 'A100';
    } else if (busyGpuTypes.some(g => g.includes('A100'))) {
      // Avoid exhausting A100 compute units simultaneously if multiple tasks run; balance to L4
      targetGpu = 'L4';
    } else {
      targetGpu = 'A100';
    }
  }

  // 3. Select Account with lowest active load
  // If a node is already linked to an account name, avoid double-charging it
  let selectedAccount = accounts[0] || 'fabianseitz98@gmail.com';
  for (const acc of accounts) {
    const isBusy = liveNodes.some(n => n.name.toLowerCase().includes(acc.split('@')[0].toLowerCase()));
    if (!isBusy) {
      selectedAccount = acc;
      break;
    }
  }

  return {
    selectedAccount,
    targetGpu,
    liveNodes,
    busyGpus: busyGpuTypes
  };
}

const server = new Server(
  { name: 'colab-worker', version: '2.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'colab_cluster_status',
        description: 'Dynamically probes all configured accounts, active Headscale Colab mesh nodes, GPU utilization, and running models.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'colab_run_job',
        description: 'Dynamically routes and starts an on-demand job (A100, L4, T4) based on currently engaged GPUs and active fleet load.',
        inputSchema: {
          type: 'object',
          properties: {
            gpu: { type: 'string', enum: ['auto', 'A100', 'L4', 'T4', 'H100', 'CPU'], default: 'auto', description: 'Target GPU or "auto" for dynamic load balancing' },
            model: { type: 'string', default: 'Qwen/Qwen2.5-Coder-7B-Instruct', description: 'Model target or training base' },
            action: {
              type: 'string',
              enum: [
                'probe', 'lora_training', 'coding_server', 'generate_video',
                'audio_transcription', 'voice_cloning', 'knowledge_distillation',
                'batch_reembedding', 'synthetic_data', 'sast_scan', 'image_generation', 'custom'
              ],
              default: 'probe'
            },
            sync_vectors: { type: 'boolean', default: true, description: 'Sync personal vector data' }
          }
        }
      },
      {
        name: 'colab_manage_session',
        description: 'Manage lifecycle of Colab worker sessions (list, new, stop, status).',
        inputSchema: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['list', 'new', 'stop', 'status'], description: 'Action to perform' },
            session_name: { type: 'string', description: 'Session identifier' },
            gpu: { type: 'string', enum: ['auto', 'A100', 'L4', 'T4', 'H100', 'CPU'], default: 'auto' }
          }
        }
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'colab_cluster_status') {
    const tokens = loadTokens();
    const liveNodes = await probeLiveFleet();

    const report = {
      dynamicDiscovery: true,
      configuredAccountsCount: Object.keys(tokens).length,
      accounts: Object.keys(tokens).map(email => ({
        email,
        activeInFleet: liveNodes.some(n => n.name.toLowerCase().includes(email.split('@')[0].toLowerCase()))
      })),
      activeGpusInUse: liveNodes.map(n => ({
        name: n.name,
        ip: n.ip,
        gpu: n.estimatedGpu,
        model: n.activeModel,
        inFlightRequests: n.runningRequests
      }))
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(report, null, 2) }]
    };
  }

  if (name === 'colab_run_job') {
    const decision = await selectDynamicAccountAndGpu(args.gpu || 'auto');
    const sessionName = `job-${Date.now().toString(36)}`;
    const action = args.action || 'probe';
    const model = args.model || 'Qwen/Qwen2.5-Coder-7B-Instruct';

    const runnerScript = '/opt/docker/stacks/jarvis/personal/colab/colab_run_worker.py';
    const cliArgs = [
      'run',
      '-s', sessionName,
      '--gpu', decision.targetGpu === 'CPU' ? 'T4' : decision.targetGpu,
      runnerScript,
      '--',
      '--action', action,
      '--model', model
    ];
    if (args.sync_vectors) {
      cliArgs.push('--sync-vectors');
    }

    const res = await runColabCli(cliArgs);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            dispatched: res.success,
            sessionName,
            routingDecision: decision,
            stdout: res.stdout,
            stderr: res.stderr,
            error: res.error
          }, null, 2)
        }
      ]
    };
  }

  if (name === 'colab_manage_session') {
    const act = args.action;
    const sName = args.session_name || 'jarvis-colab';
    let res;

    if (act === 'list') {
      res = await runColabCli(['sessions']);
    } else if (act === 'new') {
      const decision = await selectDynamicAccountAndGpu(args.gpu || 'auto');
      const gpuFlag = decision.targetGpu && decision.targetGpu !== 'CPU' ? ['--gpu', decision.targetGpu] : [];
      res = await runColabCli(['new', '-s', sName, ...gpuFlag]);
    } else if (act === 'stop') {
      res = await runColabCli(['stop', '-s', sName]);
    } else {
      res = await runColabCli(['status', '-s', sName]);
    }

    return {
      content: [{ type: 'text', text: res.stdout || res.stderr || (res.success ? 'Success' : res.error) }]
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
