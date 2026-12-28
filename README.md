# 捷運糾察隊

第一人稱的台北捷運惡搞網頁遊戲。搭上一節淡水信義線（紅線）車廂，從 R03 台北101/世貿坐到 R28 淡水，一局約 10 分鐘。

線上試玩：https://mrt-vigilante.vercel.app

## 兩個模式

開場封面可以選要當哪一邊：

- **捷運糾察隊**：在車廂裡找出違規的乘客，對他「喂！」一句叫他改。他多半會乖乖改正，偶爾回嗆「不爽打我啊」，這時可以「修正他」賞一巴掌。違規乘客有五種：
  - 背著後背包不拿下來
  - 外放追劇
  - 卡在門口不讓人下車
  - 車廂內吃鹹酥雞
  - 讓座俠：站在優先席前一直逼人讓座

  喂錯人或打錯人太多次，會被乘客 PO 上「脆」，遊戲提前結束。
- **捷運搗蛋鬼**：換你當背著後背包、手拿鹹酥雞的乘客。
  - 轉身甩包撞人：+100
  - 偷吃鹹酥雞：+100，30 秒一次
  - 站在門口卡人上下車：每卡一位 +25

  車上的保全會不定時上下車，在他 7 m 內搗蛋會記一次失誤，第 3 次就被請下車。

## 操作

| 動作 | 桌機 | 手機（橫向） |
|---|---|---|
| 移動 | WASD | 左下虛擬搖桿 |
| 轉視角 | 滑鼠 | 右半螢幕拖曳 |
| 糾察隊：喂！ | 準心對準乘客，按住 E，選一句 | 「喂！」鈕，或長按乘客 |
| 糾察隊：修正他 | 滑鼠左鍵 | 「修正他」鈕 |
| 搗蛋鬼：甩包 | 滑鼠左鍵，或水平快甩滑鼠 | 「甩！」鈕，或快速橫滑 |
| 搗蛋鬼：吃 | E | 「吃」鈕 |
| 暫停 | Esc | 左上暫停鈕 |

手機只支援橫向。

## 在本機跑

不需要安裝或建置，原生 ES modules 直接跑。用任何靜態伺服器打開專案根目錄：

```sh
python3 -m http.server 8765
# 打開 http://localhost:8765
```

除錯用的網址參數：

| 參數 | 作用 |
|---|---|
| `?mode=vigilante`、`?mode=prank` | 跳過封面，直接進該模式 |
| `?seed=123` | 固定這局的人流與違規排程 |
| `?speed=10` | 遊戲時間加速 |
| `?mute=1` | 靜音 |
| `?nolock=1` | 不用 Pointer Lock（自動化測試用） |
| `?touch=1` | 強制手機操作介面 |
| `?debug=1` | 標出違規者、角落顯示遊戲狀態 |
| `?route=short` | 短程版（101 → 東門），只有糾察隊模式 |

## 測試

純邏輯（`src/core/`）都有測試，用 Node 內建的 test runner：

```sh
node --test tests/*.mjs
```

## 專案結構

```
index.html          遊戲入口
style.css           HUD 與畫面樣式
src/core/           不碰畫面的遊戲邏輯：路線、人流、違規排程、計分、保全（同一個 seed 結果固定）
src/view/           Babylon.js 畫面：車廂、乘客模型、操作、HUD、音效
src/main.js         把 core 和 view 接起來
assets/people/      乘客 3D 模型（glb）
audio/              廣播與音效
vendor/             Babylon.js 8.0.0（含授權檔）
tests/              core 的測試
tools/              產生乘客模型、模擬用的腳本
mockups/            早期原型畫面
```

更多細節：

- [SPEC.md](SPEC.md)：糾察隊模式的完整規格
- [docs/PRANKSTER-SPEC.md](docs/PRANKSTER-SPEC.md)：搗蛋鬼模式規格
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：程式架構

## 部署

部署在 Vercel，只上傳執行需要的檔案：`index.html`、`style.css`、`src/`、`vendor/`、`audio/`、`assets/`。改了 JS 或 CSS 之後，要同步更新 `index.html` 裡的 `?v=` 版本號，避免瀏覽器吃到舊快取。

## 授權與素材

- 乘客模型改自 [Quaternius](https://quaternius.com) 的角色包，CC0 授權，見 [assets/people/LICENSE.md](assets/people/LICENSE.md)。
- Babylon.js 為 Apache 2.0 授權，見 `vendor/BABYLON-LICENSE.md`。
- 這是非官方的惡搞作品，和台北捷運公司沒有任何關係。遊戲裡的海報與台詞都是自製的戲仿內容。
