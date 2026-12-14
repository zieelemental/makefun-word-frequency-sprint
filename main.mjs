// SPDX-License-Identifier: MIT
// Fastest Top-10 Word Frequency Sprint in Node.
// The logic lives in main.mjs (main.ts is the one-line import the rules
// suggest): Node's type-stripping transform of a full main.ts measured
// ~55 ms of extra CPU per cold run locally, which counts in this bounty.
//
// Reads the only file in /input (<id>.in): lowercase ASCII words (a-z)
// separated by whitespace (space, tab, LF, CR). Writes the ten most
// frequent words to /output/<id>.out, one per line as "<word> <count>",
// sorted by count descending, then word lexicographically ascending.
// Fewer than ten distinct words: all of them are written.
//
// Approach (chosen by benchmarking against split/match + Map, a packed
// integer-key Map, and a packed-key table on prose-like, distinct-heavy,
// few-distinct, all-tie and long-word inputs):
// one pass over the raw Buffer with a custom open-addressing hash table
// in a single interleaved Int32Array (offset+1, length, count, hash per
// slot). No string is allocated per word; the hash only picks a slot and
// words are always compared in full (byte loop for short words,
// Buffer.compare for long ones), so hash collisions can never merge two
// different words. A used-slot list makes the final top-10 scan touch
// only distinct words, and candidates are compared by byte offset, so
// only the final ten words are ever turned into strings.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const name = readdirSync('/input').find((f) => f.endsWith('.in'));
const buf = readFileSync('/input/' + name);
const n = buf.length;
const imul = Math.imul;

// Table sized from the input length; grows (rehashing) past half full,
// which covers distinct-heavy inputs without paying for a huge table
// on prose-like ones.
let cap = 1024;
while (cap < n / 16 && cap < 65536) cap *= 2;
let mask = cap - 1;
let halfCap = cap >> 1; // grow threshold, hoisted out of the insert path
let table = new Int32Array(cap * 4); // per slot: offset+1, length, count, hash
let usedList = new Int32Array(cap); // slot indices in insertion order
let used = 0;

function grow() {
  const old = table;
  const oldCap = cap;
  cap *= 2;
  mask = cap - 1;
  halfCap = cap >> 1;
  table = new Int32Array(cap * 4);
  usedList = new Int32Array(cap);
  let u = 0;
  for (let i = 0; i < oldCap; i++) {
    const b = i * 4;
    if (!old[b]) continue;
    let idx = old[b + 3] & mask;
    while (table[idx * 4]) idx = (idx + 1) & mask;
    const d = idx * 4;
    table[d] = old[b];
    table[d + 1] = old[b + 1];
    table[d + 2] = old[b + 2];
    table[d + 3] = old[b + 3];
    usedList[u++] = idx;
  }
}

// Single scan. Bytes are only a-z (97-122) and whitespace (< 97), so
// one comparison classifies each byte.
let i = 0;
while (i < n) {
  while (i < n && buf[i] < 97) i++; // skip whitespace
  if (i >= n) break;
  const start = i;
  let h = 0;
  while (i < n && buf[i] >= 97) {
    h = imul(h, 39) + buf[i];
    i++;
  }
  const len = i - start;
  // Finalizer: spread the polynomial hash over the table.
  let x = imul(h ^ len, 0x9e3779b1);
  x ^= x >>> 16;
  let idx = x & mask;
  for (;;) {
    const b = idx * 4;
    const o = table[b];
    if (!o) {
      table[b] = start + 1;
      table[b + 1] = len;
      table[b + 2] = 1;
      table[b + 3] = x;
      usedList[used] = idx;
      if (++used > halfCap) grow();
      break;
    }
    if (table[b + 3] === x && table[b + 1] === len) {
      const oo = o - 1;
      let eq;
      if (len > 24) {
        eq = buf.compare(buf, start, i, oo, oo + len) === 0;
      } else {
        eq = true;
        for (let j = 0; j < len; j++) {
          if (buf[oo + j] !== buf[start + j]) { eq = false; break; }
        }
      }
      if (eq) { table[b + 2]++; break; }
    }
    idx = (idx + 1) & mask;
  }
}

// Keep the best ten, ordered by count desc then word asc. Candidates are
// compared by offset/length into the buffer; no strings yet.
const topOff = [];
const topLen = [];
const topCount = [];
function cmpWord(o1, l1, o2, l2) {
  const m = l1 < l2 ? l1 : l2;
  for (let j = 0; j < m; j++) {
    const d = buf[o1 + j] - buf[o2 + j];
    if (d) return d;
  }
  return l1 - l2; // a word that begins another comes first
}
for (let u = 0; u < used; u++) {
  const b = usedList[u] * 4;
  const c = table[b + 2];
  if (topCount.length === 10 && c < topCount[9]) continue;
  const o = table[b] - 1;
  const l = table[b + 1];
  if (topCount.length === 10 && c === topCount[9] &&
      cmpWord(o, l, topOff[9], topLen[9]) > 0) continue;
  let j = topCount.length < 10 ? topCount.length : 9;
  while (j > 0 && (topCount[j - 1] < c ||
      (topCount[j - 1] === c && cmpWord(topOff[j - 1], topLen[j - 1], o, l) > 0))) {
    if (j < 10) {
      topOff[j] = topOff[j - 1];
      topLen[j] = topLen[j - 1];
      topCount[j] = topCount[j - 1];
    }
    j--;
  }
  topOff[j] = o;
  topLen[j] = l;
  topCount[j] = c;
}

let out = '';
for (let j = 0; j < topCount.length; j++) {
  out += buf.toString('latin1', topOff[j], topOff[j] + topLen[j]) +
    ' ' + topCount[j] + '\n';
}
writeFileSync('/output/' + name.slice(0, -3) + '.out', out);
