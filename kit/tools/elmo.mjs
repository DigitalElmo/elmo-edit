#!/usr/bin/env node
import { fileURLToPath } from 'node:url';

// Commands register here as {name: () => import('./x.mjs')}; each module exports main(argv).
export const commands = {};

export async function dispatch(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !Object.hasOwn(commands, cmd)) {
    const names = Object.keys(commands);
    console.error(`Usage: node elmo.mjs <command> [...args]\nCommands: ${names.length ? names.join(', ') : '(none registered)'}`);
    return 1;
  }
  const mod = await commands[cmd]();
  await mod.main(rest);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await dispatch(process.argv.slice(2));
}
