# このフォークについて

`kakapo-105/udonarium_axe` — [Xelltis/udonarium_axe](https://github.com/Xelltis/udonarium_axe) の個人フォーク。
独自機能を加えつつ、ビルド結果を GitHub Pages で公開する。

## 公開

- URL: https://kakapo-105.github.io/udonarium_axe/
- `main` に push すると [.github/workflows/pages.yml](.github/workflows/pages.yml) が
  `npm ci && npm run build` → `dist/assets/config.json` にバックエンド URL を注入 → Pages へ配信。
- バックエンド URL はソースに入れず、リポジトリ Secret `BACKEND_URL` から注入する
  （Settings → Secrets and variables → Actions）。
- 利用ガイド（`website/` の VitePress）も同じワークフローでビルドし、アプリの隣の
  https://kakapo-105.github.io/udonarium_axe/docs/ に置く。アプリのメニューの「マニュアル」から開ける。
  - 公開パスとサイト URL は `DOCS_BASE` / `DOCS_SITE_URL` で渡す（未指定なら上流の値のまま）。
  - ガイド中の「遊ぶ場所」（上流の `https://axe.xelltis.com`）は、このビルドでだけこのフォークのアプリに置き換える。
    リポジトリの Markdown は書き換えないので、上流の取り込みで競合しない。
  - 手元で見るときは `npm --prefix website run dev`（`npm start` のアプリからメニューで開くと 404 になる）。

## 上流の取り込み（リリースタグ単位）

取り込みは手元で行う。独自機能が多く、競合なしで済むことがほとんどないため、マージは自動にしていない。

1. [.github/workflows/upstream-sync.yml](.github/workflows/upstream-sync.yml) が毎日 03:00 JST に上流の最新リリースを調べる（Actions から手動でも実行できる）
2. 新しいリリースがあれば、[scripts/upstream-check.sh](scripts/upstream-check.sh) が試しマージをして、競合の一覧とリリースノートを Issue「上流 vX.Y.Z の取り込み」にする。マージも push もしない
3. 手元の Claude Code で `/axe-upstream-merge vX.Y.Z` を実行する（手順は [.claude/skills/axe-upstream-merge/SKILL.md](.claude/skills/axe-upstream-merge/SKILL.md)）
4. main へ push すると、自動でビルドして公開される。公開版で `/sw25-test` を回してから Issue を閉じる

`upstream` remote: `https://github.com/Xelltis/udonarium_axe.git`

GitHub は、リポジトリに 60 日間動きがないと定期実行を止める。止まったら Actions の画面から有効に戻す。

## 独自機能

- feature ブランチで作って `main` にマージする。
- コミットは小さく、全体整形はしない（上流マージのコンフリクトを局所化するため）。
- 加えた機能は README の「このフォークで加えた機能」に載せる。

現在の独自機能:

- チャットのコンパクト表示 — 顔アイコンと操作ボタンを小さくし、発言と入力欄を広く使う（[コンパクトな表示](website/manual/chat.md#コンパクトな表示)）
- ココフォリアモード — 自動の視点を2Dにし、立場に応じてメニューの項目を絞り、コマの台座を隠す（[ココフォリアモード](website/manual/tabletop.md#ccfolia-mode)）
- パネルのドック — パネルを画面の左右に固定する。チャットは既定で右端に開く（[パネルを端に固定する](website/manual/tabletop.md#panel-dock)）
- テーブルの画像 — 床に絵を置き、位置や重なりを編集する。ココフォリアの画像パネルを同じ形式で取り込める（[画像](website/manual/table-image.md)）
- `{tcount}` — ターゲットを取る行でターゲットの数に置き換わる参照（[website/manual/chat-syntax.md](website/manual/chat-syntax.md#ターゲットの数を読む)）
- チャットパレットの 2 段見出し — `◆` の下に `■` の見出しを置き、見出しメニューでサブメニューとして開く（[website/manual/chat-palette.md](website/manual/chat-palette.md#見出しを-2-段にする)）
- `if(条件,真,偽)` — チャットの行・リソース操作・計算項目の式で数値を条件分岐する。リソース操作では `[2d6]` の出目と `$1` での再利用も使える（[website/manual/chat-syntax.md](website/manual/chat-syntax.md#条件で値を切り替える)）
- テーブルごとの BGM — テーブル設定で曲を選んでおくと、一覧からそのテーブルを選んだときにジュークボックスで全員に流れる（[website/manual/table-setting.md](website/manual/table-setting.md#テーブルごとの-bgm)）
- 横一列のFABメニュー — **表示**から縦並びにも切り替えられる。GM・PLツールバーは初期配置でメニューの右隣に出る
- キャラクター一覧 — 盤面左上のカードに、キャラクターの全リソースと表示項目を並べる。カードで項目を開閉し、アイコンでコマへ移動できる（[website/manual/character.md](website/manual/character.md#画面の端のキャラクター一覧)）
- マニュアル — 利用ガイドをアプリの隣（`docs/`）に公開し、アプリのメニューに「マニュアル」を追加
- MCP による AI 操作 — okamichi さんの `feat/mcp`（1.50.0 ベース）を 1.57.1 へ移植。独自にシート・チャットパレット・バフの操作を追加し、「AI操作」パネルをドラッグで動かせるよう変更。`switch_set` / `ambience_set`（押せる仕掛けと環境エフェクト・天候を AI が置く）。2026-11-20 に独自の MCP サーバー（`tools/mcp-server`）をやめ、上流の AI 連携（`tools/axe-mcp` のブリッジ）にフォークの道具を足す形へ移した（[docs/fork/ai-link-migration.md](docs/fork/ai-link-migration.md)）

## 上流から削除したワークフロー

フォークに合わないため削除済み（`git` 履歴に残る）:

- `release.yml` — semantic-release が自分の `main` にリリースコミットを push してしまう
- `deploy.yml` — 上流の AWS S3 / CloudFront 用（Secret を持っていない）
- `docs.yml` — `website/` の VitePress サイトを同じ `github-pages` 環境へ出すのでアプリ配信と衝突

`ci.yml`（Pull Request 時の lint / test / build）は残してある。
