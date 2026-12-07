// 財報狗抓取結果 JSON → 每個題材一個 Big5 CSV → XQ 自選股 .dsl
// usage: node json2dsl.js [JSON] [CSV資料夾] [輸出.dsl]
//   所有檔案都在本資料夾（statementdog-xq-dsl）內：
//   預設：JSON  = 財報狗\ 裡日期最新的 statementdog_tags_YYYYMMDD.json
//         CSV   = 題材\      （會先清掉裡面舊的 .csv）
//         .dsl  = 題材.dsl
const fs = require('fs');
const path = require('path');
const big5 = require('./big5');
const { buildDsl } = require('./build');

const dataDir = path.join(__dirname, '財報狗');
const latestJson = () => {
  const f = fs.readdirSync(dataDir).filter((x) => /^statementdog_tags_\d{8}\.json$/.test(x)).sort().pop();
  return f && path.join(dataDir, f);
};
const [
  srcArg,
  csvDir = path.join(__dirname, '題材'),
  outDsl = path.join(__dirname, '題材.dsl'),
] = process.argv.slice(2);
const src = srcArg || latestJson();
if (!src) throw new Error('找不到 JSON：' + dataDir + ' 裡沒有 statementdog_tags_YYYYMMDD.json');
console.log('讀取：' + src);

const data = JSON.parse(fs.readFileSync(src, 'utf8'));

// ---- JSON → CSV（規則與 2026-12-07 第一次產生 題材\ 時相同）----
const SUFFIX = { 台股: 'TW', 美股: 'US', 日股: 'JP', 港股: 'HK', 陸股: 'CN', 韓股: 'KR' };
const badChars = /[\\/:*?"<>|\r\n\t]/g;
const used = {};
const csvs = [];
let empty = 0, unparsed = 0;
const unknownMarkets = new Set();
for (const [tid, t] of Object.entries(data)) {
  const lines = [];
  for (const g of t.groups) {
    const tickers = [];
    for (let s of g.stocks) {
      if (s.length === 1) s = s[0].split(' ');
      if (s.length < 2 || s[0] === '?') { unparsed++; continue; }
      if (!SUFFIX[s[0]] && !/^[A-Z]{2}$/.test(s[0])) unknownMarkets.add(s[0]); // 兩碼代碼（DE、FR…）網站本來就這樣給
      const tk = `${s[1]}.${SUFFIX[s[0]] || s[0]}`;
      if (!tickers.includes(tk)) tickers.push(tk);
    }
    if (!tickers.length) continue;
    if (g.sub) lines.push(g.cat ? `${g.sub}（${g.cat}）:` : `${g.sub}:`);
    lines.push(...tickers);
  }
  if (!lines.length) { empty++; continue; }
  const name = t.name.replace(badChars, '_').trim().replace(/\.+$/, '') || tid;
  used[name] = (used[name] || 0) + 1;
  csvs.push({ file: (used[name] === 1 ? name : `${name}_${tid}`) + '.csv', text: lines.join('\r\n') + '\r\n' });
}
if (!csvs.length) throw new Error('JSON 裡沒有任何題材有成分股，網站結構可能改了，請檢查抓取結果。');

fs.mkdirSync(csvDir, { recursive: true });
for (const f of fs.readdirSync(csvDir)) if (f.toLowerCase().endsWith('.csv')) fs.unlinkSync(path.join(csvDir, f));
for (const c of csvs) fs.writeFileSync(path.join(csvDir, c.file), big5.encode(big5.normalize(c.text)));

// ---- CSV → .dsl ----
const r = buildDsl(csvDir, outDsl);

console.log(`題材總數 ${Object.keys(data).length}，有成分股 ${csvs.length}，沒有成分股 ${empty}`);
if (unparsed) console.log(`⚠ ${unparsed} 筆成分股解析失敗（網站格式可能有變）`);
if (unknownMarkets.size) console.log(`⚠ 未知的市場名稱：${[...unknownMarkets].join('、')}（代號後綴直接用原名，XQ 可能不認得）`);
for (const x of r.renamed) console.log('改名：' + x);
console.log(`CSV：${csvDir}（${csvs.length} 個）`);
console.log(`DSL：${outDsl}（清單 ${r.lists} 組、代號 ${r.symbols} 個、.KR→.KS ${r.krFix} 個、${r.bytes} bytes）`);
