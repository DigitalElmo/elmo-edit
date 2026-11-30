#!/usr/bin/env node
import { isMain } from '../graphics/engine/args.mjs';

// Commands register here as {name: () => import('./x.mjs')}; each module exports main(argv).
export const commands = {
  proof: () => import('./proof.mjs'),
  transcribe: () => import('./transcribe.mjs'),
  cut: () => import('./cut.mjs'),
  render: () => import('./render.mjs'),
  encode: () => import('./encode.mjs'),
  sfx: () => import('./sfx.mjs'),
  new: () => import('./new.mjs'),
  doctor: () => import('./doctor.mjs'),
  demo: () => import('./demo.mjs'),
  carousel: () => import('./carousel.mjs'),
  brand: () => import('./brand.mjs'),
  sync: () => import('./sync.mjs'),
  longform: () => import('./longform.mjs'),
  reframe: () => import('./reframe.mjs'),
  looks: () => import('./looks.mjs'),
  asmr: () => import('./asmr.mjs'),
  separate: () => import('./separate.mjs'),
  shot: () => import('./shot.mjs'),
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

// isMain realpaths both sides: a reel under a symlinked folder (macOS /var -> /private/var) still runs.
if (isMain(import.meta.url)) {
  process.exitCode = await dispatch(process.argv.slice(2));
}
