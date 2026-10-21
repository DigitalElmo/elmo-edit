import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const HF_VERSION = '0.8.159';

// On Windows, npm's own JS entry point (npm-cli.js / npx-cli.js) run with node, so no shell (and
// no quoting of paths with spaces) is involved. Looks next to node.exe first, then beside the
// npm_execpath npm sets for scripts; throws naming the file when neither exists.
export function npmCliScript(name, { execPath = process.execPath, env = process.env, exists = existsSync } = {}) {
  const tries = [join(dirname(execPath), 'node_modules', 'npm', 'bin', name)];
  if (env.npm_execpath) tries.push(join(dirname(env.npm_execpath), name));
  const hit = tries.find((p) => exists(p));
  if (!hit) throw new Error(`Cannot find npm's ${name} (looked in ${tries.join(', ')}). Reinstall Node.js LTS (it ships npm), e.g. winget install OpenJS.NodeJS.LTS`);
  return hit;
}

// Pure (filesystem lookup injectable): builds the command + arg array.
export function hfCommand(args, platform = process.platform, opts = {}) {
  const base = ['--yes', `hyperframes@${HF_VERSION}`, ...args];
  if (platform === 'win32') {
    return { cmd: opts.execPath ?? process.execPath, args: [npmCliScript('npx-cli.js', opts), ...base] };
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
      // With --json, HyperFrames prints its error to stdout as {"ok":false,"error":"..."}, not to stderr.
      else reject(new Error(`hyperframes ${args.join(' ')} exited ${code}\n${stderr.slice(-2000)}${stdout.trim() ? `\n${stdout.slice(-2000)}` : ''}`));
    });
  });
}
