// makefun-diff entry driver: reads every case from /input/cases.json and
// writes /output/answers.json, a JSON array of the answers in order.
//
// Fast path: the raw file bytes go to solve.js's runCasesBuffer(), which
// answers every case inside its WebAssembly module and returns the exact
// answers.json bytes. Anything it declines (an input shape it does not
// fast-path) falls back to the classic route below: JSON.parse the file
// and answer each case with run(). Outside a container MAKEFUN_INPUT_DIR
// and MAKEFUN_OUTPUT_DIR stand in for /input and /output.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, set before solve.js is imported (the
// house baseline runs with --no-incremental-marking too).
setFlagsFromString('--no-incremental-marking');

// Liftoff-only WebAssembly: on the sandbox's single CPU the TurboFan
// tier-up compilation costs more CPU than it saves, so keep the module
// on the baseline compiler.
setFlagsFromString('--no-wasm-tier-up');

const solve = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
  runCasesBuffer?: (buf: Uint8Array) => Uint8Array | null;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const raw = readFileSync(join(INPUT_DIR, 'cases.json'));
let fast: Uint8Array | null = null;
try {
  fast = solve.runCasesBuffer ? solve.runCasesBuffer(raw) : null;
} catch {
  fast = null;
}
if (fast !== null) {
  writeFileSync(join(OUTPUT_DIR, 'answers.json'), fast);
} else {
  const cases = JSON.parse(raw.toString('utf8')) as { id: string; input: unknown }[];
  const answers: unknown[] = [];
  for (const c of cases) answers.push(solve.run(c.input));
  writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
}
