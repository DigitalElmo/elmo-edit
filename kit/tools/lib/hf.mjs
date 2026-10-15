import { spawn } from 'node:child_process';

export const HF_VERSION = '0.8.159';

// Runs the pinned HyperFrames CLI through npx. Arg array only, never a shell string.
export function hf(args, { cwd } = {}) {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return new Promise((resolve, reject) => {
    const child = spawn(npx, ['--yes', `hyperframes@${HF_VERSION}`, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      // npx.cmd cannot be spawned without a shell on Node >= 22 (CVE-2024-27980 fix).
      shell: process.platform === 'win32',
    });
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
