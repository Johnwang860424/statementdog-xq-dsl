// Minimal OLE Compound File (CFB) reader for XQ .dsl files
const fs = require('fs');
const buf = fs.readFileSync(process.argv[2]);
const secSize = 1 << buf.readUInt16LE(30);
const miniSecSize = 1 << buf.readUInt16LE(32);
const dirStart = buf.readInt32LE(48);
const miniCutoff = buf.readUInt32LE(56);
const miniFatStart = buf.readInt32LE(60);
const numDifat = buf.readUInt32LE(72);
let difatStart = buf.readInt32LE(68);
const sec = (i) => buf.subarray(512 + i * secSize, 512 + (i + 1) * secSize);

let fatSecs = [];
for (let i = 0; i < 109; i++) { const v = buf.readInt32LE(76 + i * 4); if (v >= 0) fatSecs.push(v); }
for (let d = 0; d < numDifat && difatStart >= 0; d++) {
  const s = sec(difatStart);
  for (let i = 0; i < secSize / 4 - 1; i++) { const v = s.readInt32LE(i * 4); if (v >= 0) fatSecs.push(v); }
  difatStart = s.readInt32LE(secSize - 4);
}
const fat = [];
for (const fs_ of fatSecs) { const s = sec(fs_); for (let i = 0; i < secSize / 4; i++) fat.push(s.readInt32LE(i * 4)); }
const chain = (start, table) => { const r = []; let c = start; while (c >= 0 && r.length < 1e6) { r.push(c); c = table[c]; } return r; };
const readBig = (start) => Buffer.concat(chain(start, fat).map(sec));

const dir = readBig(dirStart);
const entries = [];
for (let o = 0; o + 128 <= dir.length; o += 128) {
  const nameLen = dir.readUInt16LE(o + 64);
  const name = dir.subarray(o, o + Math.max(0, nameLen - 2)).toString('utf16le');
  entries.push({ name, type: dir[o + 66], start: dir.readInt32LE(o + 116), size: dir.readUInt32LE(o + 120) });
}
const root = entries[0];
const miniStream = readBig(root.start);
const miniFat = [];
if (miniFatStart >= 0) { const m = readBig(miniFatStart); for (let i = 0; i < m.length / 4; i++) miniFat.push(m.readInt32LE(i * 4)); }
const readStream = (e) => {
  if (e.size < miniCutoff) {
    return Buffer.concat(chain(e.start, miniFat).map(i => miniStream.subarray(i * miniSecSize, (i + 1) * miniSecSize))).subarray(0, e.size);
  }
  return readBig(e.start).subarray(0, e.size);
};
const dec = new TextDecoder('big5');
const out = {};
for (const e of entries) if (e.type === 2) out[e.name] = readStream(e);
const mode = process.argv[3] || 'text';
for (const [name, data] of Object.entries(out)) {
  if (mode === 'hex' ) console.log(name, data.length, data.subarray(0, 64).toString('hex'));
  else console.log(`### ${name} (${data.length} bytes)\n${dec.decode(data).replace(/\0+$/,'')}\n`);
}
