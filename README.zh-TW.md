# Codex Auto Resume

[English](README.md)

Codex 用量用完時，不用守在電腦前。這個插件會在用量恢復後，讓同一個對話自動繼續；等待期間你送出的訊息會先排隊，之後依序寄出。Codex CLI 和桌面 App 都能用，支援 macOS 和 Linux。

```text
› 順便補上測試
• Blocked by hook
└ 已排隊（第 1 則），預計 23:45 自動送出。打錯可輸入 q:del 刪除，q:list 查看全部。
```

「Blocked by hook」是 Codex 固定顯示的字樣，代表訊息已由插件保管。

## 安裝

需要 [Node.js](https://nodejs.org) 18 以上。

```bash
codex plugin marketplace add nashwu0117/codex-auto-resume --ref stable
```

```bash
codex plugin add codex-auto-resume@codex-auto-resume
```

接著在終端機執行 `codex`，看到「Hooks need review」時檢查並信任這 3 個 hooks。核准後 CLI 和 App 都會生效；App 開著的話請重新啟動。

只裝了 App、沒有 `codex` 指令時，把上面的 `codex` 換成：

```text
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex
```

## 使用

照常使用 Codex 就好。用量用完後可以輸入：

| 輸入 | 作用 |
|---|---|
| `q:list` | 查看這個對話排隊中的訊息 |
| `q:del` | 刪除最新一則，適合打錯時用 |
| `q:del 2` | 刪除 `q:list` 中的第 2 則 |
| `q:clear` | 清空排隊，並取消自動繼續 |

這些指令不耗用量，CLI 和 App 都能用。

如果你在恢復前自己接手，或購買了 credits，插件就不會再自動送「繼續」。它也不會自動花你的 credits。

## Codex App 的排隊輸入框（macOS）

用量用完後，App 可能會停用送出按鈕，這時訊息送不到插件。「Codex Queue」會在原本輸入框的位置，換上一個可以排隊的輸入框，用法和平常一樣。先裝好插件，再執行：

```bash
sh ~/.codex/.tmp/marketplaces/codex-auto-resume/mac/install.sh
```

- 用量用完時自動出現，恢復後自動消失，切到別的 App 時會隱藏。
- 輸入訊息按 Enter 就排隊，Shift+Enter 換行，按 ✕ 刪除，按 − 先收起來。
- macOS 會請你在「隱私權與安全性 → 輔助使用」允許 Codex Queue。它只用來對準 Codex 的輸入框，並選好你正在看的對話；不允許也能用，只是要自己選對話。
- 收起來後想再叫出來，切到別的 App 再回到 Codex 就會出現，或打開 `~/Applications` 裡的 Codex Queue。

它會在登入時自動啟動，下次啟動時會改用 Codex 已下載的新版，不需要重新核准 hooks。要移除時執行：

```bash
sh ~/.codex/.tmp/marketplaces/codex-auto-resume/mac/install.sh --remove
```

## 更新

Codex 啟動時會自動下載新版。Codex 規定插件內容改變後必須重新核准，所以每次更新後會再出現一次「Hooks need review」；**核准之前插件不會運作**。

## 設定（選用）

在 `~/.codex/plugins/data/codex-auto-resume-codex-auto-resume/config.json` 建立：

```json
{
  "autoContinue": true,
  "continueMessage": "繼續",
  "language": "zh"
}
```

`autoContinue` 設為 `false` 就只排隊、不自動繼續。`language` 可用 `zh` 或 `en`。

## 限制

- 電腦要開機且醒著才會送出；睡眠時會等醒來再送。
- 已關閉的對話也會繼續。在 macOS 上，App 會在背景載入自己的對話；App 沒開的話會自動啟動。CLI 的對話由 Codex 的背景服務執行。在 Linux 上，已關閉的 App 對話會等你下次打開才執行。
- App 重新啟動後，可能會顯示「You're out of usage」並停用送出按鈕，這時插件收不到新訊息，macOS 可改用上面的排隊輸入框。之前排好的訊息都還在，也會照常送出，只是 App 畫面上不再顯示。
- 排隊只保留文字，圖片附件需要重新附上。
- 重新開機後，要再打開一次 Codex 才會繼續等待；macOS 有裝排隊輸入框的話，登入後就會自動繼續等待。
- 同一對話連續自動繼續 3 次都沒有得到回應就會停止。
- `codex exec`、SDK 和子代理不受影響。

等待紀錄在上述資料夾的 `watcher.log`。所有資料都只存在你的電腦，插件不會傳送任何使用紀錄。

## 移除

```bash
codex plugin remove codex-auto-resume@codex-auto-resume
```

## 免責聲明

這是非官方的個人專案，與 OpenAI 無關。軟體按現況免費提供，不附任何保證，使用風險自負。自動繼續代表 Codex 會在你不在場時，以該對話原有的權限執行工作並消耗用量，請先確認權限設定。

[MIT 授權](LICENSE)
