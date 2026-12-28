# BunkoDeck

<p align="center">
  <img src="public/icon-128.png" alt="BunkoDeck 圖示" width="128">
</p>

[English](README.md) | [繁體中文](README.zh-TW.md)

在網頁中將日文網路小說翻譯成繁體中文，每個作品有專屬的譯文規則，並使用你自己的 API 金鑰。

BunkoDeck 是一款專為日文網路小說讀者打造的 Chrome 擴充功能，支援在 Kakuyomu 與小説家になろう（Narou）的章節頁面內直接注入譯文，並採用 BYOK（Bring Your Own Key，自備 API 金鑰）架構，讓你用自己的模型與譯文規則享受穩定、流暢的翻譯閱讀體驗。

介面為臺灣繁體中文。

## Chrome 線上應用程式商店

BunkoDeck 現已在 [Chrome 線上應用程式商店](https://chromewebstore.google.com/detail/bunkodeck/ofbfkdbcbfhkipkoblphkpbngmepimfa) 上架。

## 功能

### 為什麼選擇 BunkoDeck

- 沉浸式雙語對照閱讀：直接在原網頁內保留章節與段落結構注入譯文，隨時可切換「雙語」、「僅譯文」或「僅原文」模式，不破壞原本的閱讀版面。
- 解決機翻痛點，跨章節譯名一致：透過自訂譯文規則，你可以針對每部作品維護專有名詞、角色譯名、稱謂與翻譯風格備註，減少人名或設定前後不一的問題。
- 金鑰與資料完全掌握在自己手裡：採用純本機 BYOK 架構，API 金鑰、翻譯進度與譯文規則皆儲存在你的瀏覽器本機，不經過開發者伺服器，直接連線至你所設定的服務提供者端點。
- 為長篇小說打造的穩定度：內建分段批次處理（附帶上下文）、重試與斷點續傳機制，即使遇到網路波動或較長的章節，也較不容易中斷或需要整篇重翻。
- 支援匯出離線保存：完成翻譯的章節可匯出為 HTML 或 Markdown 格式，方便個人整理與收藏（僅供個人閱讀使用）。

### 主要功能

- 支援網站：Kakuyomu、小説家になろう（Narou），包含 小説家になろう 的 18+ 作品
- 多組 BYOK 服務提供者支援：支援 OpenCode Go、OpenCode Zen、Gemini 與 Vercel，可依需求自由切換模型
- 譯文規則編輯器：支援針對單一作品設定詞彙對照表與翻譯風格提示，並提供 JSON 匯入與匯出功能
- 預設翻譯風格：可自訂全域的翻譯提示與語氣要求
- 本機儲存管理：清楚顯示儲存空間用量，支援檢視與清理已儲存的譯文紀錄；原文變更時會標示譯文已過時

## 畫面截圖

![BunkoDeck 在日文章節旁顯示繁體中文譯文](screenshots/Screenshot__in-page.png)

截圖使用本專案維護者為此專案撰寫的原創示範章節：「過労死社畜は剣と魔法の王宮で、なぜか幼き王子の首席家庭教師になった」（Kakuyomu 作品 ID `11054822670010807298`）。

更多截圖請見 [`screenshots/`](screenshots/)。

## 譯文規則小技巧

想更快建立完整的譯文規則，可以先手動輸入幾組範例詞彙並將譯文規則匯出為 JSON，交給外部 LLM 協助補齊其餘專有名詞後，再匯入編輯完成的 JSON 即可。匯入時會先驗證檔案，通過後才能儲存譯文規則。匯出的譯文規則不含 API 金鑰，但傳送至外部服務前仍建議先自行檢視內容。

## 系統需求

- Chrome 130 或更新版本。
- 開發時需要 Node.js 與 pnpm。

## 開始使用

```sh
pnpm install
pnpm dev      # WXT development mode
```

或自行建置擴充功能並載入：

```sh
pnpm build    # output in .output/chrome-mv3
pnpm zip      # a distributable archive
```

開啟 `chrome://extensions`，啟用開發人員模式，選擇「載入未封裝項目」，然後選取
`.output/chrome-mv3`。

接著開啟擴充功能的選項頁面，為服務提供者儲存 API 金鑰、選擇預設模型，開啟支援的章節，再從彈出式視窗開始翻譯。

## 速度與成本

以 2026-12-27 的單次離峰實測為例（使用 OpenCode Zen 搭配 `deepseek-v4.1-flash-1214`，適逢限時 60% 折扣優惠；測試當下每百萬 tokens 費率為：輸入 USD 0.12、輸出 USD 0.48、快取讀取 USD 0.0024）：

- 測試規模：單一章節共 6,552 個日文字元（分為 6 次請求，2 個並行批次，每批約 1,000 個字元）。
- 翻譯速度：每 2,000 個字元約需 90 秒。
- 翻譯成本：服務提供者主控台顯示該章節總計約 USD 0.023。

以上僅為單次實測的概略觀察，並非保證數據；實際速度與費用會依服務提供者、模型、批次大小、譯文規則與提示詞長度、尖離峰費率、重試次數及模型定價隨時間變動而有所不同。

## 開發

| 指令 | 用途 |
| --- | --- |
| `pnpm dev` | 以 WXT 開發模式執行 |
| `pnpm build` | 建置擴充功能 |
| `pnpm zip` | 建置並封裝擴充功能 |
| `pnpm check` | 完整檢查：Biome、Svelte 格式、`tsc`、`svelte-check`、單元測試與端對端測試 |
| `pnpm test` | Vitest 單元測試 |
| `pnpm test:e2e` | 建置並執行 Playwright 擴充功能測試 |
| `pnpm notices` | 重新產生 `public/THIRD-PARTY-NOTICES.md` |

技術堆疊採用 Manifest V3，以 WXT 搭配 Vite，使用嚴格模式的 TypeScript、負責彈出式視窗與選項頁面的 Svelte、執行期結構定義的 Zod、格式化與程式碼檢查的 Biome、Svelte 檔案格式化的 Prettier、單元測試的 Vitest，以及端對端測試的 Playwright。單元測試置於原始碼旁；端對端測試位於 `e2e/`，並使用模擬的服務提供者——測試不會呼叫真實的服務提供者。

## 文件

| 文件 | 內容 |
| --- | --- |
| `docs/PRD-001.md` | 產品需求（最高權威） |
| `docs/TDD-001.md` | 技術設計 |
| `docs/UI-001.md` | 使用者介面與互動設計 |
| `docs/ARCH-001.md` | 架構概覽 |
| `docs/CONV-001.md` | 程式碼慣例 |
| `docs/IDS.md` | 識別碼登記 |
| `AGENTS.md` | 貢獻者與代理程式的工作協議 |

## 隱私

- 沒有伺服器、沒有分析工具，也沒有遙測。
- 小說文字只會在送往你所選服務提供者的請求中離開你的裝置。
- API 金鑰會留在裝置上，絕不會出現在日誌、匯出內容或譯文中。
- 本擴充功能只要求本機儲存空間，以及 Kakuyomu、小説家になろう 和各支援服務提供者 API 端點的存取權限。

本擴充功能不會收集或上傳你的 API 金鑰至開發者伺服器；翻譯請求僅會在你主動執行翻譯時，直接傳送至你所設定的第三方 API 服務提供者。

獨立隱私權政策見 [PRIVACY.md](PRIVACY.md)。

## 範圍

本擴充功能不支援其他網站、批次抓取章節、在使用者之間分享譯文、盜版連結，或帳號、付款與伺服器。

## 授權

BunkoDeck 的原始碼公開，採用 PolyForm Noncommercial License 1.0.0 授權，歡迎檢視程式碼或提出 Issue：
https://github.com/hj-core/bunkodeck

PolyForm Noncommercial License 1.0.0 - 見 [LICENSE.md](LICENSE.md)。

Required Notice: Copyright (c) 2026 hj-core (https://github.com/hj-core/bunkodeck)

第三方聲明見 [public/THIRD-PARTY-NOTICES.md](public/THIRD-PARTY-NOTICES.md)。
