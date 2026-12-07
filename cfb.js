// Minimal OLE Compound File (CFB v3, 512-byte sectors) reader/writer
const fs = require('fs');

function read(path) {
  const buf = fs.readFileSync(path);
  const secSize = 1 << buf.readUInt16LE(30);
  const miniSecSize = 1 << buf.readUInt16LE(32);
  const dirStart = buf.readInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const miniFatStart = buf.readInt32LE(60);
  const numDifat = buf.readUInt32LE(72);
  let difatStart = buf.readInt32LE(68);
  const sec = (i) => buf.subarray(512 + i * secSize, 512 + (i + 1) * secSize);
  const fatSecs = [];
  for (let i = 0; i < 109; i++) { const v = buf.readInt32LE(76 + i * 4); if (v >= 0) fatSecs.push(v); }
  for (let d = 0; d < numDifat && difatStart >= 0; d++) {
    const s = sec(difatStart);
    for (let i = 0; i < secSize / 4 - 1; i++) { const v = s.readInt32LE(i * 4); if (v >= 0) fatSecs.push(v); }
    difatStart = s.readInt32LE(secSize - 4);
  }
  const fat = [];
  for (const f of fatSecs) { const s = sec(f); for (let i = 0; i < secSize / 4; i++) fat.push(s.readInt32LE(i * 4)); }
  const chain = (start, table) => { const r = []; let c = start; while (c >= 0 && r.length < 1e7) { r.push(c); c = table[c]; } return r; };
  const readBig = (start) => Buffer.concat(chain(start, fat).map(sec));
  const dir = readBig(dirStart);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = dir.readUInt16LE(o + 64);
    entries.push({ name: dir.subarray(o, o + Math.max(0, nameLen - 2)).toString('utf16le'), type: dir[o + 66], start: dir.readInt32LE(o + 116), size: dir.readUInt32LE(o + 120) });
  }
  const miniStream = readBig(entries[0].start);
  const miniFat = [];
  if (miniFatStart >= 0) { const m = readBig(miniFatStart); for (let i = 0; i < m.length / 4; i++) miniFat.push(m.readInt32LE(i * 4)); }
  const out = new Map();
  for (const e of entries) {
    if (e.type !== 2) continue;
    const data = e.size < miniCutoff
      ? Buffer.concat(chain(e.start, miniFat).map(i => miniStream.subarray(i * miniSecSize, (i + 1) * miniSecSize)))
      : readBig(e.start);
    out.set(e.name, data.subarray(0, e.size));
  }
  return out;
}

// streams: array of [name, Buffer] in root storage. All streams go to regular sectors
// unless < 4096 bytes, in which case they go to the mini stream.
function write(path, streams) {
  const SS = 512, MSS = 64, CUTOFF = 4096;
  const ENDCHAIN = -2, FREE = -1, FATSECT = -3, DIFSECT = -4;

  // --- mini stream
  const miniFat = [];
  const miniParts = [];
  const info = streams.map(([name, data]) => {
    if (data.length >= CUTOFF || data.length === 0) return { name, data, mini: false };
    const n = Math.ceil(data.length / MSS);
    const start = miniFat.length;
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? ENDCHAIN : start + i + 1);
    const padded = Buffer.alloc(n * MSS); data.copy(padded);
    miniParts.push(padded);
    return { name, data, mini: true, start };
  });
  const miniStream = Buffer.concat(miniParts);

  // --- directory: root + streams, tree = balanced BST by CFB name ordering, all black
  const cmp = (a, b) => (a.length !== b.length ? a.length - b.length : (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0));
  const order = info.map((x, i) => i).sort((a, b) => cmp(info[a].name, info[b].name));
  const L = new Array(info.length).fill(-1), R = new Array(info.length).fill(-1);
  const D = new Array(info.length).fill(0);
  let maxDepth = 0;
  const build = (lo, hi, depth) => { // returns dir id (index+1)
    if (lo > hi) return -1;
    const mid = (lo + hi) >> 1; const idx = order[mid];
    D[idx] = depth; if (depth > maxDepth) maxDepth = depth;
    L[idx] = build(lo, mid - 1, depth + 1); R[idx] = build(mid + 1, hi, depth + 1);
    return idx + 1;
  };
  const rootChild = build(0, order.length - 1, 0);
  // midpoint tree: leaves only at maxDepth or maxDepth-1, so red at maxDepth keeps black-height equal
  const color = (i) => (D[i] === maxDepth && maxDepth > 0 ? 0 : 1);
  const numDirEntries = info.length + 1;
  const dirSectors = Math.ceil(numDirEntries * 128 / SS);

  // --- sector layout: [big streams][ministream][minifat][dir][fat][difat]
  const bigs = info.filter(x => !x.mini && x.data.length > 0);
  let next = 0;
  const alloc = (bytes) => { const n = Math.ceil(bytes / SS); const s = next; next += n; return { start: n ? s : ENDCHAIN, n }; };
  for (const b of bigs) b.alloc = alloc(b.data.length);
  const msAlloc = alloc(miniStream.length);
  const mfAlloc = alloc(miniFat.length * 4);
  const dirAlloc = alloc(dirSectors * SS);
  // FAT/DIFAT sizing
  let fatN = 1, difatN = 0;
  for (;;) {
    const total = next + fatN + difatN;
    const needFat = Math.ceil(total / (SS / 4));
    const needDifat = needFat > 109 ? Math.ceil((needFat - 109) / (SS / 4 - 1)) : 0;
    if (needFat === fatN && needDifat === difatN) break;
    fatN = needFat; difatN = needDifat;
  }
  const fatStart = next; next += fatN;
  const difatStart = next; next += difatN;
  const totalSecs = next;

  const fat = new Array(fatN * SS / 4).fill(FREE);
  const chainSet = (a) => { for (let i = 0; i < a.n; i++) fat[a.start + i] = i === a.n - 1 ? ENDCHAIN : a.start + i + 1; };
  for (const b of bigs) chainSet(b.alloc);
  if (msAlloc.n) chainSet(msAlloc);
  if (mfAlloc.n) chainSet(mfAlloc);
  chainSet(dirAlloc);
  for (let i = 0; i < fatN; i++) fat[fatStart + i] = FATSECT;
  for (let i = 0; i < difatN; i++) fat[difatStart + i] = DIFSECT;

  const out = Buffer.alloc(512 + totalSecs * SS);
  // header
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(out, 0);
  out.writeUInt16LE(0x3e, 24); out.writeUInt16LE(3, 26); out.writeUInt16LE(0xfffe, 28);
  out.writeUInt16LE(9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(0, 40); out.writeUInt32LE(fatN, 44); out.writeInt32LE(dirAlloc.start, 48);
  out.writeUInt32LE(0, 52); out.writeUInt32LE(CUTOFF, 56);
  out.writeInt32LE(mfAlloc.n ? mfAlloc.start : ENDCHAIN, 60); out.writeUInt32LE(mfAlloc.n, 64);
  out.writeInt32LE(difatN ? difatStart : ENDCHAIN, 68); out.writeUInt32LE(difatN, 72);
  const fatList = Array.from({ length: fatN }, (_, i) => fatStart + i);
  for (let i = 0; i < 109; i++) out.writeInt32LE(i < fatList.length ? fatList[i] : FREE, 76 + i * 4);
  // DIFAT sectors
  let rest = fatList.slice(109);
  for (let d = 0; d < difatN; d++) {
    const base = 512 + (difatStart + d) * SS;
    for (let i = 0; i < SS / 4 - 1; i++) out.writeInt32LE(rest.length ? rest.shift() : FREE, base + i * 4);
    out.writeInt32LE(d === difatN - 1 ? ENDCHAIN : difatStart + d + 1, base + SS - 4);
  }
  const secOff = (s) => 512 + s * SS;
  for (const b of bigs) b.data.copy(out, secOff(b.alloc.start));
  if (msAlloc.n) miniStream.copy(out, secOff(msAlloc.start));
  if (mfAlloc.n) {
    const base = secOff(mfAlloc.start);
    for (let i = 0; i < mfAlloc.n * SS / 4; i++) out.writeInt32LE(i < miniFat.length ? miniFat[i] : FREE, base + i * 4);
  }
  for (let i = 0; i < fat.length; i++) out.writeInt32LE(fat[i], secOff(fatStart) + i * 4);
  // directory
  const dirBase = secOff(dirAlloc.start);
  const writeEntry = (id, name, type, l, r, c, start, size, col = 1) => {
    const o = dirBase + id * 128;
    const nb = Buffer.from(name + '\0', 'utf16le');
    if (nb.length > 64) throw new Error('name too long: ' + name);
    nb.copy(out, o); out.writeUInt16LE(nb.length, o + 64);
    out[o + 66] = type; out[o + 67] = col; // 0 red, 1 black
    out.writeInt32LE(l, o + 68); out.writeInt32LE(r, o + 72); out.writeInt32LE(c, o + 76);
    out.writeInt32LE(start, o + 116); out.writeUInt32LE(size, o + 120);
  };
  writeEntry(0, 'Root Entry', 5, -1, -1, rootChild, msAlloc.n ? msAlloc.start : ENDCHAIN, miniStream.length);
  info.forEach((x, i) => {
    const start = x.data.length === 0 ? ENDCHAIN : x.mini ? x.start : x.alloc.start;
    writeEntry(i + 1, x.name, 2, L[i], R[i], -1, start, x.data.length, color(i));
  });
  // unused dir slots
  for (let id = numDirEntries; id < dirSectors * 4; id++) {
    const o = dirBase + id * 128;
    out.writeInt32LE(-1, o + 68); out.writeInt32LE(-1, o + 72); out.writeInt32LE(-1, o + 76);
  }
  fs.writeFileSync(path, out);
}

module.exports = { read, write };
