# XQ 全球贏家 自選股 .dsl 工具

把財報狗（statementdog.com）的題材股抓下來，轉成 XQ 全球贏家可以匯入的自選股 .dsl。需要 Node.js。

## 使用流程

**1. 抓取（約 80 分鐘）**

用 Chrome 打開 https://statementdog.com/tags ，按 F12 開 Console，貼上 `財報狗\browser_scrape.js` 的全部內容後按 Enter。第一次貼上時，Chrome 會要求先輸入 `allow pasting`。

- 抓完頁面上方會出現**橘色按鈕**。按下後在存檔對話框選 `statementdog-xq-dsl\財報狗` 資料夾，檔名用預設的 `statementdog_tags_YYYYMMDD.json`。第一次要自己找到這個資料夾，之後 Chrome 會記住。
- 抓取期間不要關閉或重新整理分頁。
- 中途要停，輸入 `__sd.stop = true`。之後再貼一次，會從斷點繼續。
- 只想測試幾頁，先執行 `window.__SD_LIMIT = 5` 再貼上，結果會顯示在 Console，不會存檔。
- 由 Claude 透過瀏覽器擴充功能執行時（無法操作存檔對話框）：抓完執行 `__sd.download()`，再由 Claude 把「下載」裡的檔案搬到 `財報狗\`。
- 網站有限流（HTTP 429），程式已經放慢速度並會自動重試，不要改快。
- 財報狗是付費服務，請確認使用條款，限個人使用。

也可以直接跟 Claude 說「照這個資料夾的 `README.md` 重抓財報狗題材並產出 dsl」，並告訴它資料夾的位置。

**2. 轉成 CSV 和 .dsl**（在本資料夾執行）

```
node json2dsl.js
```

- 讀取 `財報狗\` 裡日期最新的 `statementdog_tags_YYYYMMDD.json`。
- 產出 `statementdog-xq-dsl\題材\`（每個題材一個 CSV，會先清掉裡面舊的 CSV）和 `statementdog-xq-dsl\題材.dsl`。
- 也可以指定路徑：`node json2dsl.js <JSON> <CSV資料夾> <輸出.dsl>`

**3. 在 XQ 匯入 `statementdog-xq-dsl\題材.dsl`**（已確認一次匯入 1747 組沒有問題）

所有檔案都在 `statementdog-xq-dsl` 資料夾內，不會用到「下載」或桌面。

## 檔案

| 檔案 | 用途 |
|---|---|
| `財報狗\browser_scrape.js` | 在 Chrome 執行的抓取程式 |
| `財報狗\statementdog_tags_*.json` | 每次抓到的原始資料，依日期保留。有它就能重建全部 CSV 和 .dsl |
| `題材\`、`題材.dsl` | 產出的 CSV 和 XQ 匯入檔（可隨時用 `json2dsl.js` 重新產生） |
| `json2dsl.js` | JSON → CSV → .dsl，平常只需要用這個 |
| `build.js` | 只把 CSV 資料夾轉成 .dsl：`node build.js <CSV資料夾> <輸出.dsl>` |
| `cfb.js`、`big5.js` | 共用模組（OLE 檔案讀寫、Big5 編碼） |
| `dsl.js` | 把 .dsl 解碼成文字，方便檢查：`node dsl.js <檔案.dsl>` |
| `stgcheck.ps1` | 匯入失敗時，用 Windows 內建 API 檢查 .dsl 結構：`powershell -File stgcheck.ps1 -Paths <檔案.dsl>` |

## 網站改版時

`browser_scrape.js` 依賴財報狗的頁面結構：

- `sitemap.xml.gz` 裡的 `/tags/<編號>`
- 題材頁的 `section.benefit-master-detail`（分環節）或 `#stock-list-body`（單一清單）

抓完時如果 Console 顯示「全部題材都沒有成分股」或「成分股解析失敗」很多，就是網站改版了，需要修改解析程式。

正常情況下，大約三成題材本來就沒有成分股（2026-12-07：2,445 個題材中有 1,747 個有成分股），這些題材不會產生清單。

## .dsl 格式說明

`.dsl` 是 XQ 全球贏家（嘉實資訊）匯出的自選股檔案，結構分兩層。

**1. 外層：OLE 複合文件**

和舊版 Office .doc/.xls 用的容器相同，檔頭是 `D0 CF 11 E0`。所有 stream 都放在根目錄：

| Stream 名稱 | 內容 |
|---|---|
| `_SSHeader_` | 36 bytes：前 4 bytes 為 0，接著是 ASCII 名稱，其餘補 0。**要寫 `Test`**（寫中文名稱的那一版匯入失敗） |
| `FileHeadFileCount` | 4 bytes，uint32 little-endian，記錄清單組數 |
| `FileContentSymbolList_0` … `_N-1` | 每組清單一個 stream |

**2. 內層：Big5 純文字**，每組清單一行，不加結尾字元：

```
1,{GUID};清單名稱,[分組標題:],代號.市場,代號.市場,...
```

- `{GUID}`：每組清單一個隨機 GUID，大寫，不加大括號
- 以 `:` 結尾的項目是**分組標題**（分隔線），例如 `晶圓代工（上游）:`
- 清單名稱和代號都不能含有 `,` 或 `;`
- 市場後綴：`.TW` 台股（上市、上櫃都是）、`.US` 美股、`.JP` 日股、`.KS` 韓股（**不是 `.KR`**，程式會自動轉換）、`.HK` 港股、`.TF` 台灣期貨
- XQ 系統內建的自選股清單，GUID 位置改寫成 `XQSYSLIST1` 之類的代號

**CSV 格式**（`build.js` 的輸入）：一個 CSV 對應一組清單，檔名就是清單名稱；Big5 編碼、CRLF 換行，每行一個代號，以 `:` 結尾的行是分組標題。
