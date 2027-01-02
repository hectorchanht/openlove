# OpenLove

**[繁體中文](README.md) | [English](README.en.md)**

愛是萬物的最高層次。

網站：https://openlove.dawnstudio.app/

狀態：每日流程、七課、每週一問，以及 Dawn 帳戶的同一份記錄已上線（2027-01-01）。下一步：每日提醒，由你選擇是否開啟。

## 記錄與帳戶

未登入時，記錄存於瀏覽器（`openlove-log`，見 `record.js`）。登入後，由 OpenLove 自己的 D1 保存：每位用戶、每日、每件事一行（`schema.sql`）。每行記下改動次數，單數為已完成，雙數為已取消；合併時取較大的數。因此兩部裝置的記錄會合為一份，已取消的亦不會再出現。課堂行動與每週答案（`openlove-carry`）不會離開裝置。

- API：`functions/api/[[path]].js`。登入：`@dawn-studio/auth`，以自動生成的副本存於 `functions/_vendor/`（更新方法見 `test/vendor.mjs`）。
- Pages 項目的 bindings：`ACCOUNTS_DB`（D1，先套用 auth 套件的 `schema.sql`，再套用此 repo 的）及 `RESEND_API_KEY`（secret）。Preview 與 production 各用獨立的一套。未設定時，頁面會隱藏登入功能，只使用裝置上的記錄。
- 推送至 `preview` branch，可先在 https://preview.openlove.pages.dev 試用改動，再推送至 `main`。
- 測試：`cd test && npm ci && npm test`。

來源：Dawn 紀錄中的創始構想檔案（2026-11-21）。
