# TOEIC-Sprint-Tracker

專為《國際學村 新制多益 狠準 6 回》6 週衝刺（目標 **785 分**）打造的純本機單頁網頁應用程式（Local Web App）。

- **純靜態前端（HTML + CSS + Vanilla JS）**，無後端、無帳號登入、無雲端同步、無外部 CDN 依賴，離線也能使用。
- **直接雙擊 `index.html` 即可開啟**，不需要安裝 Node.js 或啟動伺服器。
- **所有紀錄皆存於瀏覽器 `LocalStorage`**（key: `toeic_sprint_tracker_v1`），並支援一鍵「匯出備份 JSON / 匯入還原 JSON」。

---

## 三大核心功能

### 1. 弱點單題聽力循環播放器（聽力循環）
- 支援 **手機多選 MP3**（`<input type="file" accept="audio/*" multiple>`），並保留電腦版「載入資料夾（`webkitdirectory`）」與拖曳載入；所有音檔透過 `URL.createObjectURL` 本機播放，絕不上傳伺服器。
- **播速切換**：`0.8x`、`1.0x`、`1.15x`、`1.25x`（自動記憶）。
- **單題自動循環**開關與 **A-B 區間循環**（第 1 下設 A 點、第 2 下設 B 點開始循環、第 3 下清除）。
- **三色狀態標記**：`未聽（⚪）` / `待重聽（🔴）` / `已聽懂（🟢）`，並可一鍵篩選「只播待重聽」清單循環聽完。
- 狀態統一依 **「檔名」** 保存在 `LocalStorage`，手機或電腦重開瀏覽器後重選同批 MP3 即會自動還原紅／綠燈標記。

### 2. 錯題與生字間隔重複抽考卡（SRS 抽考卡）
- 內建「貼上 Gemini JSON 匯入」文字框，自動移除 ```` ```json ```` 標記、驗證欄位並依 `id` 去重（可勾選重複時更新題目內容並保留熟練進度）。
- 匯入新卡片時自動寫入本地新增日期 `addedDate: "YYYY-MM-DD"`（若 JSON 已提供則保留）；在「題庫管理」可依 **新增日期**（舊資料自動歸類為「未記錄」）篩選並點擊 **「抽考目前篩選結果」** 複習指定批次卡片。
- 內建極簡 **SRS 間隔重複演算法**（4 個熟練等級）：
  - `[1]` 新卡片／忘記 → **1 天後**
  - `[2]` 有點印象 → **3 天後**
  - `[3]` 熟悉 → **7 天後**
  - `[4]` 精通 → **14 天後**
- 首頁儀表板自動列出 **今日到期必刷卡片** 數量與預覽，點擊即可開始抽考。
- 卡片正面顯示標籤（Test 回數、Part、類型）與題幹／挖空句；點擊翻面或按 `Space` 顯示正確答案、白話考點解析、同義替換（synonyms）與例句。

### 3. 6 回各 Part 弱點儀表板（儀表板總覽）
- 支援 **貼上 Gemini 成績 JSON 一鍵匯入**（單一物件 `{...}` 或陣列 `[{...}]`，自動支援 ```` ```json ```` 標記；若包含選填 `cards` 陣列，會同步依 `id` 去重匯入 SRS 抽考卡題庫）。
- 保留 Test 1 ～ Test 6 手動成績表單：測驗日期、聽力分數（0–495）、閱讀分數（0–495），以及 Part 1～7 各自錯題數。
- 純 SVG **總分／聽力／閱讀趨勢折線圖**，內建 **785 分目標虛線** 與滑鼠懸停數據提示。
- 自動統計所有已考回數的 **Part 1～7 累計錯題佔比**，並用高亮卡片標出 **目前最拖分的前兩個 Part**。

---

## 鍵盤快捷鍵

### 聽力循環播放器（在「聽力循環」分頁）
| 按鍵 | 功能 |
| --- | --- |
| `Space` | 播放／暫停 |
| `←` / `→` | 快退／快轉 3 秒 |
| `N` / `P` | 下一題／上一題 |
| `L` | 切換單題自動循環 |
| `A` | 設定 A 點 → 設定 B 點循環 → 清除 A-B |
| `R` | 標記為「待重聽（紅燈）」 |
| `G` | 標記為「已聽懂（綠燈）」 |

### SRS 抽考卡（在「SRS 抽考卡 → 開始抽考」）
| 按鍵 | 功能 |
| --- | --- |
| `Space` | 翻面顯示／隱藏答案解析 |
| `1` | 忘記 → 1 天後 |
| `2` | 有點印象 → 3 天後 |
| `3` | 熟悉 → 7 天後 |
| `4` | 精通 → 14 天後 |

---

## 與 Gemini 對接的標準 JSON Schema

```json
[
  {
    "id": "T1-P5-104",
    "test": 1,
    "part": "Part 5",
    "type": "grammar",
    "front": "The board approved the proposal ______ the budget constraints.",
    "answer": "despite",
    "explanation": "空格後接名詞片語（the budget constraints），不能選連接詞 although，須選介系詞 despite。",
    "synonyms": ["in spite of", "regardless of"],
    "example": "Despite the delay, the shipment arrived intact."
  }
]
```

> 建議在「SRS 抽考卡 → 貼上 Gemini JSON 匯入」頁面直接點擊「複製 Gemini 出題 Prompt」，貼給 Gemini 即可穩定產生完全相容的 JSON。

---

## 儀表板成績匯入 JSON Schema

```json
{
  "test": 1,
  "date": "2026-12-28",
  "listeningScore": 300,
  "readingScore": 250,
  "partErrors": {
    "part1": 1,
    "part2": 8,
    "part3": 12,
    "part4": 10,
    "part5": 11,
    "part6": 5,
    "part7": 18
  },
  "cards": [
    {
      "id": "T1-P5-104",
      "test": 1,
      "part": "Part 5",
      "type": "grammar",
      "front": "The board approved the proposal ______ the budget constraints.",
      "answer": "despite",
      "explanation": "空格後接名詞片語，不能選連接詞 although，須選介系詞 despite。",
      "synonyms": ["in spite of", "regardless of"],
      "example": "Despite the delay, the shipment arrived intact."
    }
  ]
}
```

> 支援單一物件 `{...}` 或陣列 `[{...}]`；`cards` 為選填欄位，單獨匯入成績時可省略或傳 `[]`。

---

## 部署到 GitHub Pages

本專案為純靜態 HTML/CSS/JS，所有資源皆採用 `./` 相對路徑，且內含 `.nojekyll` 檔，無需任何建置步驟：

1. 建立新的 GitHub Repository（公開或私人皆可），將整個資料夾的檔案推上 `main` 分支。
2. 進入 Repository 的 **Settings → Pages**。
3. **Build and deployment → Source** 選擇 `Deploy from a branch`，Branch 選 `main`、資料夾選 `/ (root)`，點擊 **Save**。
4. 等待約 1 分鐘，即可透過 `https://<你的帳號>.github.io/<repo名稱>/` 在電腦與手機開啟。

## 手機加到主畫面（全螢幕獨立 App 體驗）

專案內建 `manifest.json` 與 `sw.js`（Service Worker，採用 **Network-First / Cache Fallback** 策略，確保更新上線後能優先抓取新版且離線仍可開啟），支援 **Android Brave／Chrome 獨立安裝**（無網址列的全螢幕 App）：

- **Android（Brave / Chrome / Edge）**：開啟 GitHub Pages 網址 → 右上角選單 `⋮` → **「安裝應用程式」** 或 **「加到主畫面」**。
- **iPhone / iPad（Safari）**：開啟 GitHub Pages 網址 → 底部 **分享圖示** → **「加入主畫面」**。
- 安裝後會以獨立全螢幕視窗開啟（`display: standalone`），底部固定顯示 **「聽力 / 單字卡 / 儀表板」** 單手導覽列，聽力播放器亦自動切換為大顆觸控按鈕。
- 手機播放 MP3 時請點擊 **「🎵 選取 MP3 音檔（支援手機多選）」**；只要檔名相同，每次重開瀏覽器再選同批音檔都會自動還原之前的紅燈／綠燈狀態。

---

## 備份與還原

由於所有資料存於本機瀏覽器的 `LocalStorage`，清除瀏覽器網站資料或更換電腦前，請先點擊右上角 **「匯出備份」** 下載 `.json` 檔案；日後點擊 **「匯入還原」** 即可完整回復所有成績、聽力紅綠燈狀態與 SRS 抽考卡進度。
