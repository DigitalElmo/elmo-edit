// Test helpers for the voice track: every camera's decoded sound gets a stand-in wav name, and the per-run input seeks
// are written out as text ("seek=start=A:end=B,") so a test can read which stretch of which recording a run plays.
import { voiceGraph } from '../../kit/tools/lib/longform.mjs';

export const wavsFor = (e) => Object.fromEntries(Object.keys(e.cams).map((c) => [c, `${c}.wav`]));
const r6 = (x) => Math.round(x * 1e6) / 1e6;
export const seeks = (v) => v.inputs.map((i) => { const a = Number(i[i.indexOf('-ss') + 1]); return [r6(a), r6(a + Number(i[i.indexOf('-t') + 1])), i.at(-1)]; });
export const voice = (e, laid, fps, opts = {}) => {
  const v = voiceGraph(e, laid, fps, { wavs: wavsFor(e), ...opts });
  return { ...v, text: [...v.graph, ...seeks(v).map(([a, b, f]) => `seek=start=${a}:end=${b},${f}`)].join(';') };
};
