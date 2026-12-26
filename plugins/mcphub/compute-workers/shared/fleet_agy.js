/**
 * Remote AGY CLI dispatch helper for compute-workers MCP.
 */
import { execFile } from 'node:child_process';
import { NODES, normalizeNodeKey } from './compute_nodes.js';

export async function fleetAgyExec(args = {}) {
  const target = normalizeNodeKey(args.node || args.target || 'oracle');
  const prompt = String(args.prompt || '').trim();
  if (!prompt) {
    return { isError: true, content: [{ type: 'text', text: 'prompt is required for fleet_agy_exec' }] };
  }
  const node = NODES[target];
  if (!node?.sshHost) {
    return { isError: true, content: [{ type: 'text', text: `SSH host not configured for node "${target}".` }] };
  }
  const cwd = String(args.cwd || node.defaultWorkspace || '.');
  const timeoutSec = Math.min(Math.max(15, Number(args.timeout_seconds || 180)), 600);
  const remoteCmd = `cd ${JSON.stringify(cwd)} && agy --print ${JSON.stringify(prompt)}`;
  return await new Promise((resolve) => {
    execFile(
      'ssh',
      ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', node.sshHost, remoteCmd],
      { timeout: timeoutSec * 1000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const text = (stdout || stderr || (error ? error.message : 'no output')).trim();
        resolve({
          isError: Boolean(error),
          content: [{ type: 'text', text: text.slice(0, 8000) }],
        });
      }
    );
  });
}
