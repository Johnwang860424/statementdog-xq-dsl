// Big5 (CP950) encode/decode. Node 只內建 Big5 解碼，編碼表由解碼器反推。
const dec = new TextDecoder('big5', { fatal: true });

const enc = new Map();
const addRange = (leads) => {
  for (const lead of leads) for (let t = 0x40; t <= 0xfe; t++) {
    if (t > 0x7e && t < 0xa1) continue;
    let ch; try { ch = dec.decode(Buffer.from([lead, t])); } catch { continue; }
    if (ch.length >= 1 && ch !== '�' && !enc.has(ch)) enc.set(ch, Buffer.from([lead, t]));
  }
};
// 先用標準 Big5 區（A1–F9），再補其他區
addRange(Array.from({ length: 0xfa - 0xa1 }, (_, i) => 0xa1 + i));
addRange(Array.from({ length: 0xa1 - 0x81 }, (_, i) => 0x81 + i).concat([0xfa, 0xfb, 0xfc, 0xfd, 0xfe]));

// Big5 存不下、但有合理替代的字元
const SUBST = { '‐': '-', '‑': '-', '‒': '-', '–': '-' };
const normalize = (s) => s.replace(/[‐-–]/g, (c) => SUBST[c]);

function encode(s) {
  return Buffer.concat([...s].map((ch) => {
    if (ch.charCodeAt(0) < 0x80) return Buffer.from(ch, 'latin1');
    const b = enc.get(ch);
    if (!b) throw new Error(`無法轉成 Big5 的字元 "${ch}" (U+${ch.codePointAt(0).toString(16).toUpperCase()})：${s}`);
    return b;
  }));
}

const decode = (buf) => dec.decode(buf);

module.exports = { encode, decode, normalize };
