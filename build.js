// CSV 資料夾（Big5，每個 CSV 一組清單）→ XQ 自選股 .dsl
// usage: node build.js <CSV資料夾> <輸出.dsl> [標頭=Test] [起始=0] [數量=0(全部)]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfb = require('./cfb');
const big5 = require('./big5');

function buildDsl(dirIn, outPath, { header = 'Test', offset = 0, limit = 0 } = {}) {
  const files = fs.readdirSync(dirIn).filter((f) => f.toLowerCase().endsWith('.csv'))
    .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW-u-co-stroke'))
    .slice(offset, limit ? offset + limit : undefined);
  if (!files.length) throw new Error('資料夾裡沒有 CSV：' + dirIn);

  const streams = [];
  const hdr = Buffer.alloc(36); big5.encode(header).copy(hdr, 4); // XQ 只認 ASCII 標頭，保持 "Test"
  streams.push(['_SSHeader_', hdr]);
  const cnt = Buffer.alloc(4); cnt.writeUInt32LE(files.length);
  streams.push(['FileHeadFileCount', cnt]);

  let symbols = 0, krFix = 0;
  const renamed = [];
  const usedNames = new Set();
  files.forEach((f, i) => {
    const raw = f.replace(/\.csv$/i, '');
    const base = big5.normalize(raw);
    let name = base;
    for (let k = 2; usedNames.has(name); k++) name = `${base} (${k})`;
    if (name !== raw) renamed.push(`${raw} -> ${name}`);
    usedNames.add(name);
    if (/[,;]/.test(name)) throw new Error('清單名稱含有 , 或 ; ：' + name);

    const items = big5.decode(fs.readFileSync(path.join(dirIn, f)))
      .split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      .map((s) => {
        if (s.endsWith(':')) return s;
        symbols++;
        if (/\.KR$/i.test(s)) { krFix++; return s.replace(/\.KR$/i, '.KS'); } // XQ 韓股用 .KS
        return s;
      });
    for (const it of items) if (/[,;]/.test(it)) throw new Error(`${f} 的項目含有 , 或 ; ：${it}`);

    const line = `1,${crypto.randomUUID().toUpperCase()};${name},${items.join(',')}`;
    const bytes = big5.encode(line);
    if (big5.decode(bytes) !== line) throw new Error('Big5 轉換前後不一致：' + f);
    streams.push([`FileContentSymbolList_${i}`, bytes]);
  });

  cfb.write(outPath, streams);
  return { lists: files.length, symbols, krFix, renamed, bytes: fs.statSync(outPath).size };
}

module.exports = { buildDsl };

if (require.main === module) {
  const [dirIn, outPath, header = 'Test', off = '0', lim = '0'] = process.argv.slice(2);
  if (!dirIn || !outPath) {
    console.error('usage: node build.js <CSV資料夾> <輸出.dsl> [標頭=Test] [起始=0] [數量=0(全部)]');
    process.exit(1);
  }
  const r = buildDsl(dirIn, outPath, { header, offset: +off, limit: +lim });
  for (const x of r.renamed) console.error('改名：' + x);
  console.log(`完成：${outPath}\n清單 ${r.lists} 組、代號 ${r.symbols} 個（.KR→.KS ${r.krFix} 個）、${r.bytes} bytes`);
}
