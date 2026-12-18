// Fastest Top-10 Word Frequency Sprint in Node.
//
// Reads the one input file in MAKEFUN_INPUT_DIR (fallback /input),
// counts lowercase a-z words separated by whitespace, and writes the
// ten most frequent words to the matching .out file in
// MAKEFUN_OUTPUT_DIR (fallback /output): "word count" per line,
// count descending, ties in ascending lexicographic (byte) order,
// fewer lines when there are fewer than ten distinct words.

const { readdirSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const files = readdirSync(inDir);
let name = files[0];
for (const f of files) {
  if (f.endsWith('.in')) { name = f; break; }
}

const text = readFileSync(join(inDir, name), 'latin1');
const parts = text.split(/[^a-z]+/);

const counts = new Map();
for (let i = 0; i < parts.length; i++) {
  const w = parts[i];
  if (w === '') continue;
  const c = counts.get(w);
  counts.set(w, c === undefined ? 1 : c + 1);
}

// Keep only the best ten, best first, instead of sorting every word.
const topW = [];
const topC = [];
for (const [w, c] of counts) {
  let i = topW.length;
  if (i === 10) {
    const lastC = topC[9];
    if (c < lastC || (c === lastC && w > topW[9])) continue;
    i = 9;
  }
  while (i > 0) {
    const pc = topC[i - 1];
    if (pc > c || (pc === c && topW[i - 1] < w)) break;
    topW[i] = topW[i - 1];
    topC[i] = pc;
    i--;
  }
  topW[i] = w;
  topC[i] = c;
}

let out = '';
for (let i = 0; i < topW.length; i++) {
  out += topW[i] + ' ' + topC[i] + '\n';
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, name.replace(/\.in$/, '.out')), out);
