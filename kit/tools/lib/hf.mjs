import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

export const HF_VERSION = '0.8.159';

// Pure: builds the command + arg array. On Windows, run npm's npx-cli.js with node
// directly so no shell (and no quoting of paths with spaces) is involved.
export function hfCommand(args, platform = process.platform) {
  const base = ['--yes', `hyperframes@${HF_VERSION}`, ...args];
  if (platform === 'win32') {
    const npxCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    return { cmd: process.execPath, args: [npxCli, ...base] };
  }
  return { cmd: 'npx', args: base };
}

// Runs the pinned HyperFrames CLI through npx. Arg array only, never a shell string.
export function hf(args, { cwd } = {}) {
  const { cmd, args: full } = hfCommand(args);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, full, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`hyperframes ${args.join(' ')} exited ${code}\n${stderr.slice(-2000)}`));
    });
  });
}
