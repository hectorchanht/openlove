# OpenLove

**[繁體中文](README.md) | [English](README.en.md)**

愛是萬物的最高層次。

網站：https://openlove.dawnstudio.app/

狀態：每日流程、七課、每週一問、Dawn 帳戶的同一份記錄，以及由你選擇是否開啟的每日提醒已上線（2027-01-02）。下一步：以一條問題，助你留意對方所需。

## 記錄與帳戶

未登入時，記錄存於瀏覽器（`openlove-log`，見 `record.js`）。登入後，由 OpenLove 自己的 D1 保存：每位用戶、每日、每件事一行（`schema.sql`）。每行記下改動次數，單數為已完成，雙數為已取消；合併時取較大的數。因此兩部裝置的記錄會合為一份，已取消的亦不會再出現。課堂行動與每週答案（`openlove-carry`）不會離開裝置。

- API：`functions/api/[[path]].js`。登入：`@dawn-studio/auth`，以自動生成的副本存於 `functions/_vendor/`（更新方法見 `test/vendor.mjs`）。
- Pages 項目的 bindings：`ACCOUNTS_DB`（D1，先套用 auth 套件的 `schema.sql`，再套用此 repo 的）及 `RESEND_API_KEY`（secret）。Preview 與 production 各用獨立的一套。未設定時，頁面會隱藏登入功能，只使用裝置上的記錄。
- 每日提醒：`functions/_lib/reminders.js` 以 Web Push 寄出，每部裝置一行，屬於帳戶。`clock/` 是 Worker，每分鐘呼叫 `POST /api/reminder/tick`，不持有 key 或資料庫。Deploy 會為每個環境製作一次 key pair（`VAPID_KEYS`）。時鐘若停，十分鐘後網頁不再提供提醒，agent board 每五分鐘檢查一次，會發出警報。`reminder` workflow 是後備檢查：GitHub 的排程會遲數小時，不能當時鐘。
- 推送至 `preview` branch，可先在 https://preview.openlove.pages.dev 試用改動，再推送至 `main`。
- 測試：`cd test && npm ci && npm test`。在線上網站實測提醒（約五分鐘）：`node test/live-reminder.mjs https://preview.openlove.pages.dev`。

來源：Dawn 紀錄中的創始構想檔案（2026-11-21）。
