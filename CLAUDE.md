# 週末手機時間積分獎勵系統（MobileTimePoint）

家裡用的「手機時間存摺」PWA：React 前端放在 Vercel（從 GitHub `ITTAI7/MobileTimePoint` 自動部署），資料由手機直接打 Google Apps Script 讀寫 Google 試算表，沒有自己的伺服器。

## 先讀哪份

| 文件 | 內容 |
|---|---|
| `SYSTEM.md` | 規格與部署：API 契約、前後端耦合點、版本規則、Vercel 設定、已知問題。改程式前先讀相關段落 |
| `note.md` | 使用與維護筆記（家人怎麼用、試算表怎麼改、遇到問題怎麼辦） |
| `BUG_REPORT.md` | 程式審查的問題追蹤 |
| `ARCHITECTURE.html` | 架構與資料流圖（見下面） |

規則以 `SYSTEM.md` 為準，這裡只列最容易出事的幾條：

- **每次部署都要升版**：版本號只在 `package.json` 的 `version`，升法見 `SYSTEM.md` 第 3 節。只改文件不升版。
- **`gas/Code.gs` 不在 git 裡，是後端唯一的原始碼副本，不要刪**。改完由 Claude 執行 `node scripts/deploy-gas.mjs "版本說明"` 部署（clasp 推送 → 新版本 → 更新原部署作業 → 自動核對），**不要再請使用者手動貼**。細節見 `SYSTEM.md` 第 4 節，clasp 的通用做法與坑依 `gas-webapp-clasp` skill。
- **部署順序**：改 `doGet` 回傳格式「先前端、後 Apps Script」；新增寫入動作「先 Apps Script、後前端」。
- **公司網路**：`npm install` 要加 `--registry=https://registry.npmjs.org`，還是不行就改用手機熱點。`script.google.com` 會被公司攔截 HTTPS，在公司電腦上 App 可能顯示快取模式。

## 每日雲端備份

- `backup.py`（2026-12-08 建立）每天 17:30 由工作排程「ClaudeCLI 雲端備份」（`D:\ITTAI\ClaudeCLI\backup_all.py`）執行，備份到個人 OneDrive（位置見 `backup.py` 的 `BACKUP_DIR`）。
- 不備份 `node_modules`、`.git`、`dist`、`dev-dist`、`.env` 類。`gas/Code.gs` 有備份，這是它唯一的異地副本。
- 改完一輪想立刻備份：`python backup.py`；只看會備份哪些檔案：`python backup.py --list`。

## 架構文件：ARCHITECTURE.html

架構和資料流寫在根目錄的 `ARCHITECTURE.html`。回答架構問題，或修改會影響資料流的程式之前，先用 Grep 找 `<section id="...">` 讀相關段落。建立或修改時依 `architecture-doc` skill，改完執行 `python -X utf8 -I D:\Users\e25123\.claude\templates\architecture\check.py ARCHITECTURE.html`，必須顯示「全部通過」。

`ARCHITECTURE.html`、`vendor/`、`backup.py`、`_雲端備份紀錄/`、`_clasp/` 列在 `.git/info/exclude`：只放本機，不要 commit、push（push 了就會被 Vercel 部署出去），也不要發佈成 Artifact。

| section id | 內容 |
|---|---|
| `purpose` | 這個專案做什麼 |
| `overview` | 總覽圖（①～⑥） |
| `flow` | 讀取與登記 ①～⑤：快取秒開、背景讀取、待送清單、背景送出、確認與核對 |
| `unlock` | 家長區解鎖 ⑥～⑧：密碼雜湊、指紋（WebAuthn）、受信任裝置名單 |
| `gas` | Apps Script 與試算表（②⑤ 的細節）：三個分頁、API 動作、伺服器端保護 |
| `deploy` | 部署新版 ⑨～⑫：GitHub → Vercel、手機自動換新、Apps Script 用 clasp 部署與核對 |
| `backup` | 每日雲端備份 ⑬～⑮ |
| `files` | 檔案用途 |
| `privacy` | 資料去向與保密邊界 |
| `commands` | 觸發方式與指令 |
| `deps` | 外部相依 |
| `maintain` | 怎麼修改這份文件 |
