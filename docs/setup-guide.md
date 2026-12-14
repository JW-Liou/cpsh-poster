# CPSH 投稿系統 — 設定教學

這些步驟只需要做一次。**所有密碼、token 都由你自己貼，不要傳到聊天室給任何人。**

---

## A. 建立 GitHub repo（放網頁用）

1. 打開 <https://github.com/new>
2. Repository name 填 `cpsh-poster`
3. 選 **Public**（免費的 GitHub Pages 只能用公開 repo；裡面不會放任何密碼）
4. 其他都不要勾（不要加 README），按 **Create repository**
5. 進到 repo 的 **Settings → Pages**，在 **Build and deployment → Source** 選 **GitHub Actions**
6. 把 repo 網址（像 `https://github.com/你的帳號/cpsh-poster`）告訴 Claude

第一次推送程式時，電腦會跳出 GitHub 登入視窗，請你自己登入。

---

## B. 建立網頁的登入帳號（Supabase）

1. 打開 <https://supabase.com/dashboard/project/rcjeriecevsswajjpqrw/auth/users>
2. 按 **Add user → Create new user**
3. 填你的 Email 和一組密碼，勾選 **Auto Confirm User**，按 **Create user**
4. 打開 <https://supabase.com/dashboard/project/rcjeriecevsswajjpqrw/auth/providers>（或左側 Authentication → Sign In / Providers）
5. 把 **Allow new users to sign up** 關掉，按 **Save**（這樣別人就不能自己註冊）

之後網頁就用這組 Email + 密碼登入。

---

## C. Tellonym token（已完成，token 失效時再做一次）

1. 電腦 Chrome 打開 tellonym.me 並登入
2. 按 **F12 → 網路（Network）**，點 **Fetch/XHR**
3. 打開收件匣，在清單裡點一個 `web?…` 開頭的請求
4. 在 **標頭（Headers）→ 要求標頭** 找到 `authorization: Bearer ……`，複製 `Bearer ` 後面那串
5. 貼到網頁「設定」頁的 **Tellonym token**，按儲存

網頁上方如果出現紅字「抓取錯誤：auth…」，就代表 token 失效了，照這裡重做一次。

---

## D. IG 授權（Meta 開發者平台）

你的 IG 必須是**專業帳號**（商業或創作者）。

1. 打開 <https://developers.facebook.com/apps>，用你的 Facebook 帳號登入（第一次會要求註冊成開發者，照畫面完成）
2. 按 **建立應用程式（Create app）**
   - 應用程式名稱隨便取，例如 `cpsh-poster`
   - 用途（Use case）選 **管理 Instagram 上的訊息和內容（Manage messaging & content on Instagram）**
   - 一路按下一步到建立完成
3. 進到應用程式主控台後，左側點 **Instagram → API setup with Instagram business login（使用 Instagram 商業登入的 API 設定）**
4. 在 **Generate access tokens（產生存取權杖）** 區塊按 **Add account**，用你**投稿 IG 帳號**登入並允許所有權限
   - 如果說帳號沒有權限：左側 **App roles → Roles → Add People** 把這個 IG 加為 **Instagram Tester**，再到 IG App → 設定 → 網站權限 → 應用程式和網站 → **測試人員邀請** 接受，然後回來重做第 4 步
5. 帳號旁邊按 **Generate token**，再登入一次 IG，畫面會顯示一長串 token，**複製**（這是 60 天的長效 token，之後系統每週會自動延長）
6. 同一個區塊裡，帳號名稱旁邊有一串數字 ID，這就是 **IG 使用者 ID**，複製起來
7. 確認權限有 **instagram_business_basic** 和 **instagram_business_content_publish**（左側 Use cases → Customize → Permissions，沒有就按 Add）
8. App 保持在**開發模式（Development）**就好，不需要送審

---

## E. 貼到網頁設定頁

1. 打開網頁（GitHub Pages 網址），登入，按右上角 **設定**
2. 分別貼上 **IG access token**、**IG 使用者 ID**，各自按儲存
3. 三項都顯示 **已設定 ✓** 就完成了

---

## 平常怎麼用

- 系統每 10 分鐘自動抓新投稿，也可以按 **抓新投稿** 立刻抓
- **待處理**：新投稿。可以 **編輯**（改錯字、遮名字）、**略過**、**發布**
- 按 **發布** 後幾秒內就會出現在 IG，卡片會移到 **已發布**，附上 IG 連結
- **失敗** 的卡片會寫原因。重試前先到 IG 看一下是不是其實已經發出去了
- 字太多會自動做成多張輪播；超過 10 張會要求你先編輯縮短
