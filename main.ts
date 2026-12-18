// Fastest Top-10 Word Frequency Sprint in Node.
//
// Reads the one input file in MAKEFUN_INPUT_DIR (fallback /input),
// counts lowercase a-z words separated by whitespace, and writes the
// ten most frequent words to the matching .out file in
// MAKEFUN_OUTPUT_DIR (fallback /output): "word count" per line,
// count descending, ties in ascending lexicographic (byte) order,
// fewer lines when there are fewer than ten distinct words.
//
// Speed design (measured against split/match/Map variants on the
// practice example and synthetic prose, many-distinct, short-word,
// tie-heavy and long-word inputs):
//
// * One byte scan of the raw Buffer; no string is allocated per word
//   occurrence in the common path.
// * A word of at most 11 letters is encoded as an exact integer:
//   base-27 digits 1..26, padded on the right with zero digits to
//   11 places. The padded value stays below 27^11 < 2^53, so it is
//   exact in a double, and its numeric order is exactly the words'
//   lexicographic order (a word that begins another has a zero digit
//   where the longer word has 1..26, so it sorts first). Counts live
//   in a flat open-addressing table (Float64 keys, Uint32 counts);
//   the slot hash mixes the unpadded code, and equality is the full
//   padded key, so hash collisions can never merge two words.
// * Words longer than 11 letters fall back to a string Map in that
//   path (they are rare in prose-like text).
// * When a sample of the file shows long words dominate (average
//   word length over 16), an offset hash table is used instead: it
//   stores each distinct word's hash, offset and length in the input
//   buffer and confirms a hash hit with a native Buffer.compare, so
//   even 3,000-letter words are never copied or allocated.
// * Only the best ten are kept, by insertion into a 10-slot list;
//   distinct words are never sorted, and a candidate whose count is
//   below the current 10th count costs one comparison.

const { readdirSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const files = readdirSync(inDir);
let name = files[0];
for (let i = 0; i < files.length; i++) {
  if (files[i].endsWith('.in')) { name = files[i]; break; }
}

const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// Sample the head of the file to pick the counting strategy.
let sampleLetters = 0;
let sampleWords = 0;
{
  const m = n < 16384 ? n : 16384;
  let inWord = false;
  for (let i = 0; i < m; i++) {
    const c = buf[i];
    if (c >= 97 && c <= 122) {
      sampleLetters++;
      if (!inWord) { sampleWords++; inWord = true; }
    } else {
      inWord = false;
    }
  }
}

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489,
  10460353203, 282429536481, 7625597484987, 205891132094649,
  5559060566555523];

function decode(key) {
  let s = '';
  for (let p = 10; p >= 0; p--) {
    const d = Math.floor(key / POW27[p]) % 27;
    if (d === 0) break;
    s += String.fromCharCode(96 + d);
  }
  return s;
}

let out = '';

if (sampleWords > 0 && sampleLetters > sampleWords * 16) {
  // Long-word path: offset hash table over the input buffer.
  let cap = 1024;
  while (cap < n / 16 && cap < 1048576) cap <<= 1;
  let mask = cap - 1;
  let hashes = new Uint32Array(cap);
  let starts = new Uint32Array(cap);
  let lens = new Uint32Array(cap);
  let cnts = new Uint32Array(cap);
  const used = [];

  const grow = () => {
    const oldUsed = used.slice();
    const oldHashes = hashes, oldStarts = starts, oldLens = lens, oldCnts = cnts;
    cap <<= 1;
    mask = cap - 1;
    hashes = new Uint32Array(cap);
    starts = new Uint32Array(cap);
    lens = new Uint32Array(cap);
    cnts = new Uint32Array(cap);
    used.length = 0;
    for (let u = 0; u < oldUsed.length; u++) {
      const s = oldUsed[u];
      let slot = oldHashes[s] & mask;
      while (cnts[slot] !== 0) slot = (slot + 1) & mask;
      hashes[slot] = oldHashes[s];
      starts[slot] = oldStarts[s];
      lens[slot] = oldLens[s];
      cnts[slot] = oldCnts[s];
      used.push(slot);
    }
  };

  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    let h = 2166136261;
    while (i < n) {
      c = buf[i];
      if (c < 97 || c > 122) break;
      h = Math.imul(h ^ c, 16777619);
      i++;
    }
    const len = i - start;
    const hu = h >>> 0;
    let slot = h & mask;
    while (true) {
      if (cnts[slot] === 0) {
        if (used.length > cap * 0.7) {
          grow();
          slot = h & mask;
          while (cnts[slot] !== 0) slot = (slot + 1) & mask;
        }
        hashes[slot] = hu;
        starts[slot] = start;
        lens[slot] = len;
        cnts[slot] = 1;
        used.push(slot);
        break;
      }
      if (hashes[slot] === hu && lens[slot] === len &&
          buf.compare(buf, starts[slot], starts[slot] + len, start, i) === 0) {
        cnts[slot]++;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }

  // Best ten: entries are [count, start, len]; Buffer.compare with
  // the target/source argument order below returns the sign of
  // (first word - second word) in byte order, prefix-shorter first.
  const top = [];
  for (let u = 0; u < used.length; u++) {
    const s = used[u];
    const c = cnts[s], st = starts[s], ln = lens[s];
    let j = top.length;
    if (j === 10) {
      const last = top[9];
      if (c < last[0]) continue;
      if (c === last[0] &&
          buf.compare(buf, last[1], last[1] + last[2], st, st + ln) > 0) continue;
      j = 9;
    }
    while (j > 0) {
      const p = top[j - 1];
      if (p[0] > c) break;
      if (p[0] === c &&
          buf.compare(buf, st, st + ln, p[1], p[1] + p[2]) < 0) break;
      top[j] = p;
      j--;
    }
    top[j] = [c, st, ln];
  }
  for (let j = 0; j < top.length; j++) {
    const e = top[j];
    out += buf.toString('latin1', e[1], e[1] + e[2]) + ' ' + e[0] + '\n';
  }
} else {
  // Common path: integer-encoded short words in a flat table.
  // Capacity at least n/3 (power of two, at least 1024) always
  // exceeds the number of distinct short words: each distinct word
  // of length L occupies at least L+1 input bytes at its first
  // occurrence, lengths 1 and 2 have only 26 and 702 words, and
  // length 3 or more gives at most n/4 distinct words.
  let cap = 1024;
  while (cap < n / 3) cap <<= 1;
  const mask = cap - 1;
  const keys = new Float64Array(cap);
  const cnts = new Uint32Array(cap);
  const used = [];
  const long = new Map();

  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    let code = 0;
    let len = 0;
    while (i < n) {
      c = buf[i];
      if (c < 97 || c > 122) break;
      code = code * 27 + (c - 96);
      len++;
      i++;
    }
    if (len <= 11) {
      const key = code * POW27[11 - len];
      let slot = Math.imul(code, 2654435761) & mask;
      while (true) {
        const k = keys[slot];
        if (k === key) { cnts[slot]++; break; }
        if (k === 0) {
          keys[slot] = key;
          cnts[slot] = 1;
          used.push(slot);
          break;
        }
        slot = (slot + 1) & mask;
      }
    } else {
      const w = buf.toString('latin1', start, i);
      const v = long.get(w);
      long.set(w, v === undefined ? 1 : v + 1);
    }
  }

  // Best ten: entries are [count, paddedKey, wordOrNull]. Numeric
  // key order is lexicographic order, so short words compare
  // without decoding; a word is decoded only when it must be
  // compared against a long word or written out.
  const top = [];
  const consider = (c, key, w) => {
    let j = top.length;
    if (j === 10) {
      const last = top[9];
      if (c < last[0]) return;
      if (c === last[0]) {
        if (w === null && last[2] === null) {
          if (key > last[1]) return;
        } else {
          const cw = w === null ? decode(key) : w;
          const lw = last[2] === null ? (last[2] = decode(last[1])) : last[2];
          if (cw > lw) return;
        }
      }
      j = 9;
    }
    while (j > 0) {
      const p = top[j - 1];
      if (p[0] > c) break;
      if (p[0] === c) {
        if (w === null && p[2] === null) {
          if (p[1] < key) break;
        } else {
          const cw = w === null ? decode(key) : w;
          const pw = p[2] === null ? (p[2] = decode(p[1])) : p[2];
          if (pw < cw) break;
        }
      }
      top[j] = p;
      j--;
    }
    top[j] = [c, key, w];
  };
  for (let u = 0; u < used.length; u++) {
    const s = used[u];
    consider(cnts[s], keys[s], null);
  }
  for (const [w, c] of long) consider(c, 0, w);

  for (let j = 0; j < top.length; j++) {
    const e = top[j];
    out += (e[2] === null ? decode(e[1]) : e[2]) + ' ' + e[0] + '\n';
  }
}

const outPath = outDir + '/' + name.replace(/\.in$/, '.out');
try {
  writeFileSync(outPath, out);
} catch (e) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outPath, out);
}
