#!/usr/bin/env node
import { fileURLToPath } from 'node:url';

// Commands register here as {name: () => import('./x.mjs')}; each module exports main(argv).
export const commands = {
  proof: () => import('./proof.mjs'),
  transcribe: () => import('./transcribe.mjs'),
  cut: () => import('./cut.mjs'),
  render: () => import('./render.mjs'),
  encode: () => import('./encode.mjs'),
  sfx: () => import('./sfx.mjs'),
};

export async function dispatch(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !Object.hasOwn(commands, cmd)) {
    const names = Object.keys(commands);
    console.error(`Usage: node elmo.mjs <command> [...args]\nCommands: ${names.length ? names.join(', ') : '(none registered)'}`);
    return 1;
  }
  const mod = await commands[cmd]();
  const code = await mod.main(rest);
  return typeof code === 'number' ? code : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await dispatch(process.argv.slice(2));
}
