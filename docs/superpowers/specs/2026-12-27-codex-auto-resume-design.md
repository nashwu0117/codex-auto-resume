# codex-auto-resume 設計

**目的：** Codex（CLI 與桌面 App）用量用完時，不必守在電腦前。任務在恢復後自動繼續，期間送出的訊息先排隊、之後依序寄出。免費開源給所有人用。

## 目標
- 任務因用量限制中斷，恢復後在同一個對話自動送出「繼續」；使用者已自己接手就取消。
- 沒用量時送出的訊息由插件保管並顯示預計時間，恢復後依序寄出。
- `q:list` 查看、`q:clear` 清空目前對話的排隊，不耗用量。
- 新版由 Codex 內建的 marketplace 更新機制取得；測試通過才發布到 `stable`。

## 不做
- 不繞過用量限制、不換帳號、不自動花 credits 或重置次數。
- 不模擬鍵盤滑鼠、不改 Codex 程式、不收集資料。
- 不介入 `codex exec`、SDK 與子代理。
- 第一版不支援 Windows，不保存圖片附件，不會喚醒電腦。

## 做法比較
| 做法 | 取捨 |
|---|---|
| **Codex 插件 hooks + 等待程式（採用）** | CLI 與 App 共用；用官方 `codex queue` 送回原對話 |
| 只靠 `codex queue` | 沒用量時 Codex 仍會送出並失敗，訊息遺失 |
| 模擬鍵盤 | 容易送錯對話，App 改版就壞 |

## 已實測的行為（codex-cli 0.177.4）
- `UserPromptSubmit` 可擋下訊息，模型不會收到請求。
- `PostModelRequest` 失敗時帶有 `You've hit your usage limit` 錯誤文字。
- `account/rateLimits/read` 回傳 `ordinaryUsageAllowed` 與 `resetsAt`。
- `codex queue` 約 10 秒內送達其他程序開著的對話；對話關閉時留在 Codex 佇列，等下次開啟。
- Git marketplace 會自動更新已安裝的插件，但 Codex 的信任雜湊涵蓋整個插件資料夾，**每次更新後使用者要重新核准 hooks**。這是 Codex 的安全設計，不繞過。因此插件放在子資料夾，README 等變動不會觸發重新核准。

## 安全
- 訊息先標記為已送再呼叫 Codex，失敗才放回，避免重複寄出。
- 同一對話連續自動繼續 3 次都沒有成功的回應就停止。
- 查不到用量時放行使用者的訊息，不擋。

## 0.2.0 補充
- `q:del [編號]` 刪除單則；不帶編號時刪除最新一則。
- App 的隱藏請求（例如建議下一則訊息）沒有對話檔，`transcript_path` 為 `null`，一律不介入。
- CLI 對話已關閉時用 `codex queue --resume` 交給 Codex 背景服務。App 對話不這樣做，因為背景服務會占用對話，App 會暫時打不開。
- 更新後由新版 hook 換掉舊版等待程式。
