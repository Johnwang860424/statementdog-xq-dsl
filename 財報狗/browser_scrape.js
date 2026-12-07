// 財報狗題材抓取：在 Chrome 開 https://statementdog.com/tags ，按 F12 → Console，
// 把整個檔案貼上後按 Enter（第一次貼上時 Chrome 會要求先輸入 allow pasting）。
//
// - 會從 sitemap 找出所有題材，逐頁慢速抓取（約 0.7 秒一頁，全部約 80 分鐘），
//   遇到限流（HTTP 429）會自動等待重試。
// - 抓完頁面上方會出現橘色按鈕，按下後選 statementdog-xq-dsl\財報狗 資料夾，存成 statementdog_tags_YYYYMMDD.json。
//   （Chrome 會記住這個資料夾，下次對話框直接開在這裡。）
// - 抓取期間不要關閉或重新整理分頁。中途停掉（輸入 __sd.stop = true）後再貼一次，會從斷點繼續。
// - 只想測試幾頁：先執行 window.__SD_LIMIT = 5 再貼上。測試模式只顯示結果，不會存檔。
// - 由 Claude 透過瀏覽器擴充功能執行時（無法操作存檔對話框）：抓完執行 __sd.download()，
//   再把「下載」裡的檔案搬到 statementdog-xq-dsl\財報狗\。
(async () => {
  const sd = (window.__sd = window.__sd || { res: {}, err: {} });
  sd.stop = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log('%c[財報狗]', 'color:#c60;font-weight:bold', ...a);

  // ---------- 解析單一題材頁 ----------
  const parse = (h) => {
    const d = new DOMParser().parseFromString(h, 'text/html');
    const h1 = d.querySelector('h1');
    const name = (h1 ? h1.textContent : d.title).replace(/\s+/g, ' ').trim().replace(/概念股.*$/, '');
    const sec = d.querySelector('section.benefit-master-detail');
    const groups = [];
    if (sec) { // 新版題材頁：分環節（上游/中游/下游…）
      const labs = {};
      sec.querySelectorAll('label[data-topic-id]').forEach((l) => {
        labs[l.dataset.topicId] = [...l.querySelectorAll('span')].map((s) => s.textContent.replace(/\s+/g, ' ').trim());
      });
      sec.querySelectorAll('article[data-topic-id]').forEach((a) => {
        const stocks = [...a.querySelectorAll('.benefit-company-row')].map((row) => {
          const t = row.textContent.replace(/\s+/g, ' ').trim();
          const m = t.match(/^(\S+) (\S+) (.*?) (受惠\S+)/); // 市場 代號 名稱 受惠程度
          return m ? [m[1], m[2], m[3]] : ['?', t];
        });
        const L = labs[a.dataset.topicId] || [];
        groups.push({ cat: L[0] || '', sub: L[1] || '', stocks });
      });
    } else { // 舊版題材頁：單一清單
      const stocks = [...d.querySelectorAll('#stock-list-body a.stock-list-item-link')].map((a) => {
        const code = a.getAttribute('href').split('/')[2];
        return [/^\d/.test(code) ? '台股' : '美股', code, a.textContent.trim()];
      });
      groups.push({ cat: '', sub: '', stocks });
    }
    return { name, groups };
  };

  // ---------- 1. 從 sitemap 取得所有題材編號 ----------
  if (!sd.ids) {
    const res = await fetch('/sitemap.xml.gz');
    if (!res.ok) throw new Error('讀不到 sitemap：HTTP ' + res.status);
    let txt;
    try { txt = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text(); }
    catch (e) { txt = await (await fetch('/sitemap.xml.gz')).text(); }
    sd.ids = [...new Set([...txt.matchAll(/statementdog\.com\/tags\/(\d+)/g)].map((m) => m[1]))];
    if (!sd.ids.length) throw new Error('sitemap 裡找不到任何題材，網站結構可能改了');
  }
  const limit = window.__SD_LIMIT || 0;
  const todo = sd.ids.filter((id) => !sd.res[id]).slice(0, limit || undefined);
  log(`題材共 ${sd.ids.length} 個，已抓 ${Object.keys(sd.res).length} 個，這次要抓 ${todo.length} 個`);

  // ---------- 2. 逐頁慢速抓取 ----------
  let done = 0;
  for (const id of todo) {
    if (sd.stop) { log('已停止，再貼一次會從斷點繼續'); return; }
    for (let tries = 0; ; ) {
      let r;
      try { r = await fetch('/tags/' + id); } catch (e) { sd.err[id] = String(e); break; }
      if (r.status === 429) {
        if (++tries >= 8) { sd.err[id] = 429; break; }
        await sleep(Math.min(60000, 15000 * tries)); continue;
      }
      if (!r.ok) { sd.err[id] = r.status; break; }
      try { sd.res[id] = parse(await r.text()); delete sd.err[id]; } catch (e) { sd.err[id] = 'parse ' + e; }
      break;
    }
    if (++done % 50 === 0) log(`進度 ${done}/${todo.length}，失敗 ${Object.keys(sd.err).length}`);
    await sleep(700);
  }

  // ---------- 3. 檢查並匯出 ----------
  const all = Object.values(sd.res);
  const withStocks = all.filter((t) => t.groups.some((g) => g.stocks.length)).length;
  const unparsed = all.reduce((n, t) => n + t.groups.reduce((m, g) => m + g.stocks.filter((s) => s[0] === '?').length, 0), 0);
  log(`完成：成功 ${all.length}，有成分股 ${withStocks}，失敗 ${Object.keys(sd.err).length}，成分股解析失敗 ${unparsed}`);
  if (Object.keys(sd.err).length) log('失敗清單（再貼一次會重試）：', sd.err);
  if (all.length && !withStocks) log('⚠ 全部題材都沒有成分股，網站結構可能改了，請回報給 Claude 修正');

  if (limit) { log('測試模式，不存檔。樣本：', all.slice(-limit)); return; }
  if (Object.keys(sd.err).length) log('⚠ 有頁面失敗，仍可先存已抓到的部分；之後再貼一次可重試失敗的頁面並重新存檔');

  // 存檔：用「另存新檔」對話框存到 statementdog-xq-dsl\財報狗\（Chrome 會記住這個資料夾）
  const d = new Date();
  const fileName = `statementdog_tags_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const json = () => JSON.stringify(sd.res);
  sd.download = () => { // 備用：一般下載（會進「下載」資料夾，需要再手動搬到 財報狗\）
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json()], { type: 'application/json' }));
    a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
  };
  if (!window.showSaveFilePicker) { sd.download(); log(`瀏覽器不支援選擇存檔位置，已下載 ${fileName}，請把它搬到 statementdog-xq-dsl\\財報狗\\`); return; }
  document.getElementById('__sd_save')?.remove();
  const btn = document.createElement('button');
  btn.id = '__sd_save';
  btn.textContent = `抓取完成：按這裡把 ${fileName} 存到 statementdog-xq-dsl\\財報狗\\`;
  btn.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:16px 28px;font-size:18px;font-weight:bold;background:#c60;color:#fff;border:0;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.35);cursor:pointer';
  btn.onclick = async () => {
    try {
      const h = await showSaveFilePicker({ id: 'xq-dsl-statementdog', suggestedName: fileName, types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }] });
      const w = await h.createWritable(); await w.write(json()); await w.close();
      btn.remove();
      log(`已儲存 ${h.name}。接著在 statementdog-xq-dsl 資料夾執行：node json2dsl.js`);
    } catch (e) { if (e.name !== 'AbortError') log('存檔失敗：', e); }
  };
  document.body.appendChild(btn);
  log('抓取完成，請按頁面上方的橘色按鈕存檔（對話框請選 statementdog-xq-dsl\\財報狗 資料夾）');
})();
