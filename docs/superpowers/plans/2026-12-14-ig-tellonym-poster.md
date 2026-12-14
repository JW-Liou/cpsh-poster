# 投稿轉 IG 發文系統 — 建置計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一個雲端系統：自動抓 Tellonym 投稿 → 套 CPSH_1992 底板成圖 → 使用者在手機/電腦網頁上按「發布」→ 透過 IG 官方 API 立刻上傳。

**Architecture:** Supabase（Postgres + RLS、Storage 公開 bucket、Edge Functions、pg_cron + pg_net）做後端；純 HTML/JS 靜態網頁放 GitHub Pages 做前端。圖片在瀏覽器裡用 canvas 畫，預覽與發布用同一份程式。

**Tech Stack:** Supabase（Deno Edge Functions）、supabase-js v2（jsDelivr ESM）、Canvas 2D、Google Fonts（Gravitas One + Noto Serif TC 900）、Instagram API with Instagram Login（graph.instagram.com）、Node 內建 `node --test` 跑純邏輯測試、GitHub Pages + GitHub Actions。

**Spec:** `docs/2026-12-14-ig-tellonym-poster-design.md`

## Global Constraints

- 憑證（Tellonym token、IG access token、IG user ID、GitHub 登入、Supabase 登入帳號密碼）一律由使用者自己輸入；建置者不讀、不寫、不轉述它們的值。
- 只用 IG 官方 API 發文；不模擬網頁操作。
- caption 留空。
- 圖片 1080×1080 PNG；一則投稿最多 10 張（IG 輪播上限）。
- 沒有使用者按「發布」，系統絕不發文；任何測試發文都要先問使用者。
- 同一則投稿只能發一次（資料庫層級的狀態搶占）。
- 投稿文字一律當純文字顯示（`textContent`），絕不插進 HTML。
- 前端 repo 會是公開的（免費 GitHub Pages 需要）：repo 裡只能有 Supabase URL 和 publishable/anon key，不能有任何秘密。
- Supabase 新專案區域 `ap-northeast-1`；建立前用 `get_cost` / `confirm_cost` 確認費用為 0。

## Review Focus

1. **連按兩下或兩台裝置同時按「發布」**：只會產生一則 IG 貼文，第二次請求回 409 →（Task 6 的 claim 測試）
2. **超長或怪異的投稿**（一整串沒有空白的「哈哈哈…」、長網址、只有表情符號、3000 字）：每行都不超出文字框、表情符號不會被切半、超過 10 張就擋下並提示「太長，請編輯」→（Task 3 的版面測試）
3. **投稿內含 `<img onerror=…>` 之類的 HTML**：網頁照原樣顯示文字，不執行 →（Task 5 的 XSS 檢查步驟）
4. **Tellonym token 過期或被擋（回 401、回 HTML 驗證頁）**：狀態列顯示錯誤，已存的投稿不受影響 →（Task 2 的 `parseTells` / `fetchInbox` 測試）
5. **IG 容器一直 IN_PROGRESS、回 ERROR、或超過每日上限**：該則變成「失敗」並顯示原因，不會卡在「發布中」→（Task 6 的 `publishImages` 測試）

---

## 檔案結構

```
package.json                         "type":"module"，script: test = node --test tests/
.gitignore
site/                                GitHub Pages 根目錄
  index.html                         登入、主畫面、設定頁（三個區塊用 hash 切換）
  style.css
  config.js                          SUPABASE_URL、SUPABASE_ANON_KEY（公開值）
  render.js                          版面計算（純函式）+ canvas 繪圖
  app.js                             資料讀寫、按鈕行為
  assets/template.png                從 Canva 匯出的空白底板 1080×1080
supabase/
  migrations/0001_init.sql           資料表、RLS、函式、storage bucket
  migrations/0002_cron.sql           pg_cron 排程
  functions/_shared/tellonym.js      Tellonym 讀取與解析（純 JS，Deno 與 Node 皆可 import）
  functions/_shared/ig.js            IG 發文流程（純 JS，fetch 由外部注入）
  functions/_shared/db.ts            建立 service-role client、讀 secrets
  functions/fetch-tells/index.ts
  functions/publish/index.ts
  functions/refresh-ig-token/index.ts
tests/
  tellonym.test.js
  ig.test.js
  render.test.js
.github/workflows/pages.yml          把 site/ 部署到 Pages
.github/workflows/keepalive.yml      每天呼叫一次 fetch-tells（防暫停備援）
docs/setup-guide.md                  給使用者的中文設定教學
```

---

### Task 0: 開發環境

**Files:** Create `package.json`, `.gitignore`

- [ ] **Step 1:** `winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements`，新開 shell 後 `node --version` 顯示 v22 以上。
- [ ] **Step 2:** `git init`；`package.json` 內容 `{"name":"cpsh-poster","private":true,"type":"module","scripts":{"test":"node --test tests/"}}`；`.gitignore` 放 `node_modules/`、`supabase/.temp/`。
- [ ] **Step 3:** Commit `chore: init project`（含 `docs/`）。

### Task 1: Supabase 專案與資料庫

**Files:** Create `supabase/migrations/0001_init.sql`

**Interfaces — Produces:**
- 資料表 `tells(id bigint identity pk, tellonym_id text unique not null, original_text text not null, edited_text text, received_at timestamptz, status text not null default 'new' check in ('new','skipped','publishing','published','failed'), image_paths text[] not null default '{}', ig_media_id text, ig_permalink text, published_at timestamptz, error text, created_at timestamptz default now(), updated_at timestamptz default now())`，加 `updated_at` 自動更新 trigger。
- 資料表 `app_secrets(key text pk check in ('tellonym_token','ig_access_token','ig_user_id'), value text not null, updated_at timestamptz default now())`：RLS 開啟、**沒有任何 policy**（只有 service role 讀得到）。
- 資料表 `app_status(id int pk default 1 check (id=1), last_fetch_at timestamptz, last_fetch_error text, first_fetch_done boolean not null default false, ig_token_expires_at timestamptz, ig_token_refreshed_at timestamptz)`，預先插入一列。
- `set_secret(p_key text, p_value text) returns void`，security definer，`auth.uid() is null` 時 raise；upsert 進 `app_secrets`。
- `secret_keys_set() returns setof text`，security definer，登入者可呼叫，只回傳已設定的 key 名稱。
- `claim_tell(p_id bigint) returns tells`：`update tells set status='publishing', error=null where id=p_id and (status in ('new','skipped','failed') or (status='publishing' and updated_at < now() - interval '5 minutes')) returning *`，沒更新到就回 null。只給 service role 執行。
- RLS：`tells` 對 `authenticated` 開放 select、update；insert/delete 只有 service role。`app_status` 對 `authenticated` 開放 select。
- Storage：bucket `posts`，public；`authenticated` 可在 `posts` 裡 insert/update/delete。

- [ ] **Step 1:** `get_cost`（organization `ygtdyoiclqypxmkekbvb`、type project）→ 確認為 $0，`confirm_cost` 後 `create_project` name `cpsh-poster`、region `ap-northeast-1`。等狀態 `ACTIVE_HEALTHY`。
- [ ] **Step 2:** 寫 `0001_init.sql`，用 `apply_migration` 套用。
- [ ] **Step 3: 驗證**：`execute_sql` 以 `set local role anon; select * from app_secrets;` → 0 列；`set local role authenticated; select * from app_secrets;` → 0 列；`select claim_tell(1)` 以 authenticated 執行 → permission denied。`get_advisors`（security）沒有 ERROR 等級項目。
- [ ] **Step 4:** Commit `feat: database schema`。

### Task 2: Tellonym 讀取 + 可行性關卡

**Files:** Create `supabase/functions/_shared/tellonym.js`, `supabase/functions/_shared/db.ts`, `supabase/functions/fetch-tells/index.ts`, `tests/tellonym.test.js`

**Interfaces — Produces:**
- `TELLONYM_API = 'https://api.tellonym.me'`
- `class TellonymError extends Error { kind: 'auth'|'blocked'|'format'|'network' }`
- `parseTells(json: unknown) -> Array<{tellonymId: string, text: string, receivedAt: string|null}>`：讀 `json.tells` 或 `json.data.tells`，欄位 `id`、`tell`、`createdAt`；`tell` 為空字串或非字串的項目略過；結構不對丟 `TellonymError('format')`。
- `ParsedTell = {tellonymId: string, text: string, receivedAt: string|null}`（上一行 `parseTells` 的元素型別）
- `fetchInbox(fetchFn, token: string, limit = 50) -> Promise<ParsedTell[]>`：`GET ${TELLONYM_API}/tells?limit=${limit}`，header `authorization: Bearer ${token}`。401/403 → `'auth'`；回應不是 JSON（例如 Cloudflare 驗證頁）→ `'blocked'`；fetch 例外 → `'network'`。
- `db.ts`：`serviceClient()`、`getSecret(key) -> Promise<string|null>`、`setStatus(patch) -> Promise<void>`。
- Edge function `fetch-tells`（verify_jwt=false）：若 `app_status.last_fetch_at` 在 60 秒內 → 回 `{skipped:'throttled'}`。否則抓取、`insert … on conflict (tellonym_id) do nothing`；`first_fetch_done=false` 時這批一律以 `status='skipped'` 寫入並把它設為 true（spec §9-2）。成功時更新 `last_fetch_at`、清空 `last_fetch_error`；失敗時寫 `last_fetch_error = '<kind>: <message>'`，不動 `tells`。回 `{inserted: n}`。

- [ ] **Step 1: 寫失敗的測試** `tests/tellonym.test.js`：
  - `parseTells({tells:[{id:5807258326,tell:'hi',createdAt:'2022-08-09T21:14:27.000Z'}]})` 深等於 `[{tellonymId:'5807258326',text:'hi',receivedAt:'2022-08-09T21:14:27.000Z'}]`
  - `parseTells({data:{tells:[…]}})` 同樣可解析
  - `parseTells({tells:[{id:1,tell:''}]})` → `[]`
  - `parseTells('<html>')` 丟出 `kind==='format'`
  - `fetchInbox(fakeFetch(401), 't')` reject `kind==='auth'`
  - `fetchInbox(fakeFetch(200, '<!DOCTYPE html>…', 'text/html'), 't')` reject `kind==='blocked'`
  - `fetchInbox` 送出的 URL 等於 `https://api.tellonym.me/tells?limit=50`，header `authorization` 等於 `Bearer t`
- [ ] **Step 2:** `npm test` → FAIL（模組不存在）。
- [ ] **Step 3:** 實作 `tellonym.js`。
- [ ] **Step 4:** `npm test` → PASS。
- [ ] **Step 5:** 實作 `db.ts`、`fetch-tells/index.ts`，用 `deploy_edge_function`（files 帶上 `_shared/*`）部署，verify_jwt=false。
- [ ] **Step 6（可行性關卡，需要使用者）：** 請使用者打開 Supabase 後台 → Table Editor → `app_secrets`，自己新增一列 `key=tellonym_token`，value 貼上自己的 token（附上在電腦版 tellonym.me 找 token 的步驟）。完成後呼叫 `fetch-tells`。
  - **通過**：`select count(*), bool_and(status='skipped') from tells` → count > 0 且 true；`app_status.first_fetch_done = true`。
  - **不通過**（`blocked` / `auth` 且 token 確認無誤）：**停止**，回報使用者，討論改在使用者瀏覽器端抓取的替代做法，不繼續後面的 Task。
- [ ] **Step 7:** Commit `feat: tellonym fetch`。

### Task 3: 圖片版面與繪圖 + 字型確認關卡

**Files:** Create `site/render.js`, `site/assets/template.png`, `tests/render.test.js`

**Interfaces — Produces:**
- `LAYOUT = { size: 1080, maxWidth: 700, top: 250, bottom: 930, maxFont: 64, minFont: 30, step: 2, lineHeight: 1.5, color: '#111', maxPages: 10 }`（Step 1 量到的白框位置若不同，以量到的為準調整 `top/bottom/maxWidth`）
- `FONT_STACK = '"Gravitas One", "Noto Serif TC", serif'`
- `segmentUnits(text: string) -> string[]`：用 `Intl.Segmenter('zh-Hant',{granularity:'grapheme'})` 切字元；連續的拉丁字母/數字合成一個單位；空白附在前一單位後面。
- `wrapParagraph(text: string, maxWidth: number, measure: (s: string) => number) -> string[]`：逐單位放入；單一單位比 maxWidth 寬時再拆成字元；行首不能是 `，。、！？；：」』）)!?,.`（遇到就把它拉回上一行）。
- `layoutPages(text: string, measure: (s: string, fontSize: number) => number, opts = LAYOUT) -> { pages: Array<{fontSize: number, lines: string[]}>, tooLong: boolean }`：保留原文換行；從 maxFont 每次減 step，找第一個總行高 ≤ (bottom-top) 的字級，找到就是 1 頁。到 minFont 還放不下：用 minFont 依行數切頁（優先在段落邊界切）；超過 maxPages 時 `tooLong=true`，pages 只回前 maxPages 頁。
- `async loadAssets() -> Promise<{template: HTMLImageElement}>`：載入底板並 `await document.fonts.load('64px "Gravitas One"')`、`document.fonts.load('900 64px "Noto Serif TC"', text)`。
- `drawPage(ctx, template, page)`：畫底板，再把每行置中，整塊文字垂直置中在 top–bottom 之間。
- `async renderImages(text: string) -> Promise<{blobs: Blob[], tooLong: boolean}>`

- [ ] **Step 1:** Canva `export-design`（`DAFWq_Nv50o`，png，width 1080，height 1080）下載成 `site/assets/template.png`；量白框內側座標，必要時調整 `LAYOUT`。
- [ ] **Step 2: 寫失敗的測試** `tests/render.test.js`，`measure = (s, f) => [...new Intl.Segmenter().segment(s)].length * f`（拉丁字元以 0.6f 計）：
  - `layoutPages('Hiu 三小啦', measure)` → 1 頁、fontSize 64、lines `['Hiu 三小啦']`
  - `layoutPages('a\nb', measure).pages[0].lines` 長度 2
  - 200 個中文字 → 1 頁、fontSize < 64、每行 `measure(line, fontSize) <= 700`
  - `'哈'.repeat(300)` → 每行寬度 ≤ 700
  - 長網址 `'https://example.com/' + 'a'.repeat(200)` → 每行寬度 ≤ 700
  - 任何一行都不以 `，` 或 `。` 開頭（用 `'一二三四五六七八九十'.repeat(5) + '，好'` 這種剛好卡在行尾的字串測）
  - `'😂🙏'.repeat(100)` → 所有行連起來等於原字串、沒有任何行含孤立的 surrogate（`/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/` 不符合）
  - `'測'.repeat(6000)` → `tooLong === true`、`pages.length === 10`
- [ ] **Step 3:** `npm test` → FAIL。
- [ ] **Step 4:** 實作 `render.js`。
- [ ] **Step 5:** `npm test` → PASS。
- [ ] **Step 6（字型確認關卡，需要使用者）：** 做一個暫時頁面 `site/preview.html`，用 `python -m http.server 8000 -d site` 開在內建瀏覽器，畫出三張範例：「Hiu 三小啦」、「君君求放過😂🙏」、一段約 120 字的投稿。截圖給使用者看，確認是他要的 IG「Poster」感覺。不對就換字型再給一次。確認後刪掉 `preview.html`。
- [ ] **Step 7:** Commit `feat: post renderer`。

### Task 4: 前端網頁（登入、待處理、編輯、略過、設定）

**Files:** Create `site/index.html`, `site/style.css`, `site/config.js`, `site/app.js`

**Interfaces:**
- Consumes: `renderImages`, `layoutPages`（Task 3）；`tells`、`app_status`、`set_secret`、`secret_keys_set`（Task 1）；`fetch-tells`（Task 2）。
- Produces: `config.js` 匯出 `SUPABASE_URL`、`SUPABASE_ANON_KEY`（用 `get_project_url`、`get_publishable_keys` 取得）。`app.js` 中 `publishTell(tell)` 先留一個 stub，Task 6 補完。

行為（spec §5.2）：
- `#login`：Email + 密碼，`supabase.auth.signInWithPassword`；沒登入一律導到這裡。
- `#queue`（預設）：分頁「待處理 / 已發布 / 已略過 / 失敗」各顯示數量；卡片依 `received_at` 新到舊；卡片圖片用 `renderImages(edited_text ?? original_text)` 的第一張產生 blob URL；多張時角落標「1/3」；`tooLong` 時發布按鈕停用並顯示「太長，請編輯」。
- 「編輯」：卡片內 textarea，輸入時 300ms 後重畫預覽；「儲存」寫 `edited_text`；「還原原文」把 `edited_text` 設 null。
- 「略過」→ `status='skipped'`；「已略過」分頁的「還原」→ `status='new'`。
- 頂端「抓新投稿」→ 呼叫 `fetch-tells` 後重新載入；狀態列顯示 `last_fetch_at` 和紅色 `last_fetch_error`（如果有）。
- `#settings`：三個密碼型輸入框（Tellonym token、IG access token、IG user ID），送出呼叫 `set_secret` 後清空輸入框；用 `secret_keys_set()` 顯示「已設定 ✓ / 未設定」；顯示 `ig_token_expires_at`。
- 版面：手機一欄、≥720px 三欄；按鈕高 44px；supabase-js 用 jsDelivr ESM 並釘住確切版本號（實作時查最新 2.x）。

- [ ] **Step 1:** 寫 `config.js`、`index.html`、`style.css`、`app.js`。
- [ ] **Step 2: 驗證**：`python -m http.server 8000 -d site`，在內建瀏覽器打開。使用者先在 Supabase 後台 Authentication → Users 自己新增帳號，並關閉 Sign-ups（附教學）；使用者在瀏覽器裡自己輸入帳密登入。確認：看到 Task 2 匯入的投稿都在「已略過」；還原一則 → 出現在「待處理」且預覽圖正確；編輯文字 → 預覽更新、重新整理後仍在；手機尺寸（`resize_window` mobile）為一欄。
- [ ] **Step 3: XSS 檢查**：`execute_sql` 插入 `tellonym_id='xss-test'`、`original_text='<img src=x onerror=alert(1)>'`、`status='new'`；網頁上原樣顯示該字串、沒有跳出任何東西（`read_console_messages` 無錯誤），之後刪掉這列。
- [ ] **Step 4:** Commit `feat: web app`。

### Task 5: 自動抓取排程

**Files:** Create `supabase/migrations/0002_cron.sql`

- [ ] **Step 1:** 啟用 `pg_cron`、`pg_net`；排程 `fetch-tells-every-10m`（`*/10 * * * *`），用 `net.http_post` 呼叫 fetch-tells 的 URL，header 帶 anon key（Edge Function verify_jwt=false，不需要秘密）。`refresh-ig-token-weekly`（`0 3 * * 1`）同樣寫法，但等 Task 6 部署該 function 後才以 `0003_cron_refresh.sql` 加上。
- [ ] **Step 2: 驗證**：等 10 分鐘後 `select * from cron.job_run_details order by start_time desc limit 3` → succeeded；`app_status.last_fetch_at` 是最近 10 分鐘內。
- [ ] **Step 3:** Commit `feat: cron jobs`。

### Task 6: IG 發文 + 發布按鈕 + token 自動更新

**Files:** Create `supabase/functions/_shared/ig.js`, `supabase/functions/publish/index.ts`, `supabase/functions/refresh-ig-token/index.ts`, `tests/ig.test.js`；Modify `site/app.js`（`publishTell`）

**Interfaces — Produces:**
- `IG_API = 'https://graph.instagram.com'`
- `class IgError extends Error { step: 'container'|'status'|'publish'|'permalink'|'refresh' }`，message 帶 IG 回傳的 `error.message`。
- `publishImages({ fetchFn, igUserId, token, imageUrls, pollMs = 2000, timeoutMs = 60000, sleep }) -> Promise<{ mediaId: string, permalink: string|null }>`：
  - 1 張：`POST /{igUserId}/media` `image_url` → 容器 id。
  - 2–10 張：每張 `POST /{igUserId}/media` `image_url`、`is_carousel_item=true`；再 `POST /{igUserId}/media` `media_type=CAROUSEL`、`children=<id,id,…>`。
  - 輪詢 `GET /{containerId}?fields=status_code` 直到 `FINISHED`；`ERROR`/`EXPIRED` 或超過 timeoutMs → `IgError('status')`。
  - `POST /{igUserId}/media_publish` `creation_id` → media id；`GET /{mediaId}?fields=permalink`（失敗時 permalink 為 null，不算失敗）。
  - 所有請求帶 `access_token`；沒有 caption。
- `refreshIgToken(fetchFn, token) -> Promise<{ accessToken: string, expiresAt: Date }>`：`GET /refresh_access_token?grant_type=ig_refresh_token&access_token=…`。
- Edge function `publish`（從 `Authorization` 取 JWT，用 `auth.getUser` 驗證；沒登入 → 401）：body `{ tellId: number, imagePaths: string[] }`；每個 path 必須以 `${tellId}/` 開頭且 1–10 個，否則 400。呼叫 `claim_tell`；回 null → 409 `{error:'already_publishing_or_published'}`。成功 → `status='published'`、寫入 `ig_media_id`、`ig_permalink`、`published_at`、`image_paths`；失敗 → `status='failed'`、`error`。圖片公開網址 `${SUPABASE_URL}/storage/v1/object/public/posts/${path}`。
- Edge function `refresh-ig-token`（verify_jwt=false）：只有在 token 存在、距上次更新超過 24 小時、且 30 天內到期（或到期日未知）時才更新；更新 `app_secrets.ig_access_token`、`app_status.ig_token_expires_at`、`ig_token_refreshed_at`。
- 前端 `publishTell(tell)`：按鈕立刻改「發布中…」並停用 → `renderImages` → 上傳到 `posts/${tell.id}/${n}.png`（upsert）→ 呼叫 `publish` → 成功顯示「已發布 ✓」與「在 IG 查看」連結並移到「已發布」；409 顯示「這則已經在發布或已發布」；其他失敗移到「失敗」並顯示原因，`failed` 的卡片在 `error` 旁加註「請先到 IG 確認是否已發出」，並提供「重試」。

- [ ] **Step 1: 寫失敗的測試** `tests/ig.test.js`（假 fetch 依 URL 回傳設定好的 JSON，並記錄每次呼叫）：
  - 1 張：呼叫順序為 `POST …/123/media`（body 含 `image_url`，不含 `caption`）→ `GET …/c1?fields=status_code` → `POST …/123/media_publish`（`creation_id=c1`）→ `GET …/m1?fields=permalink`；回傳 `{mediaId:'m1', permalink:'https://instagram.com/p/x'}`
  - 3 張：三次 `is_carousel_item=true`，再一次 `media_type=CAROUSEL` 且 `children=a,b,c`
  - status 先回兩次 `IN_PROGRESS` 再 `FINISHED` → 成功，`sleep` 被呼叫 2 次
  - status 回 `ERROR` → reject `step==='status'`
  - status 一直 `IN_PROGRESS`、`timeoutMs=10`、`sleep` 立即 resolve → reject `step==='status'`
  - `media_publish` 回 `{error:{message:'Application request limit reached'}}`（HTTP 400）→ reject `step==='publish'`，message 包含該字串
  - permalink 請求失敗 → 仍 resolve，`permalink === null`
  - `refreshIgToken` 回 `{access_token:'n', expires_in:5184000}` → `accessToken==='n'`、`expiresAt` 約為現在 +60 天
- [ ] **Step 2:** `npm test` → FAIL。
- [ ] **Step 3:** 實作 `ig.js`。
- [ ] **Step 4:** `npm test` → PASS。
- [ ] **Step 5:** 實作並部署 `publish`、`refresh-ig-token`；套用 `supabase/migrations/0003_cron_refresh.sql`（每週排程，見 Task 5）；補完前端 `publishTell`。
- [ ] **Step 6: 防重複驗證**（不會真的發文）：`execute_sql` 建一列測試投稿，連續執行兩次 `select claim_tell(id)` → 第一次回該列、第二次回 null；刪掉測試列。對 `publish` 不帶 JWT 呼叫 → 401；`imagePaths` 帶別的 tellId 前綴 → 400。
- [ ] **Step 7:** Commit `feat: instagram publishing`。

### Task 7: 上線到 GitHub Pages + 設定教學

**Files:** Create `.github/workflows/pages.yml`, `.github/workflows/keepalive.yml`, `docs/setup-guide.md`

- [ ] **Step 1:** `pages.yml`：push 到 `main` 時用 `actions/upload-pages-artifact`（path `site`）+ `actions/deploy-pages` 部署。`keepalive.yml`：`schedule: '17 2 * * *'` 與 `workflow_dispatch`，用 `curl -fsS -X POST` 呼叫 `fetch-tells`（URL 與 anon key 都是公開值，可以直接寫在檔案裡）。
- [ ] **Step 2:** `docs/setup-guide.md`（中文、一步一步）：(a) 在 GitHub 建一個空的**公開** repo `cpsh-poster`，Settings → Pages → Source 選 GitHub Actions；(b) Supabase 新增登入帳號、關閉 Sign-ups；(c) 在電腦版 tellonym.me 找 token；(d) Meta 開發者平台：建立 App → 加入 Instagram 產品（API setup with Instagram login）→ 把自己的 IG 加為 Instagram tester 並在 IG 接受邀請 → 產生 token（權限含 `instagram_business_basic`、`instagram_business_content_publish`）→ 記下 IG user ID；(e) 把三個值貼進網頁的設定頁。
- [ ] **Step 3（需要使用者）：** 使用者照 (a) 建好 repo 並告訴我網址；`git remote add origin <url>`、`git push -u origin main`（GitHub 登入視窗由使用者自己完成）。Actions 跑完後 `https://<帳號>.github.io/cpsh-poster/` 在內建瀏覽器打得開。
- [ ] **Step 4:** Supabase Auth 的 Site URL / Redirect URLs 設成 Pages 網址（`get_project` 確認）。
- [ ] **Step 5:** Commit `chore: deploy workflows and setup guide` 並 push。

### Task 8: 端到端驗收（需要使用者）

- [ ] **Step 1:** 使用者照教學 (d)(e) 設好 IG；設定頁顯示三項皆「已設定 ✓」。手動觸發 `refresh-ig-token` 一次 → `ig_token_expires_at` 有值（token 剛產生不滿 24 小時時會跳過，屬正常，隔天排程會補上）。
- [ ] **Step 2:** 從 Tellonym 自己送一則測試投稿，或還原一則舊投稿。**先問使用者要不要真的發**；得到同意後，由使用者在手機上按「發布」。確認 IG 上出現貼文、與預覽一致、沒有文案，網頁顯示「已發布 ✓」與連結。
- [ ] **Step 3:** 七天後回頭檢查（或用 `get_project` 看狀態）專案沒有被暫停；若被暫停過，確認 keepalive workflow 有在跑。
- [ ] **Step 4:** 刪除 `site/preview.html`（若還在），最後 commit + push。
