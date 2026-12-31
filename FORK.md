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
- `if(条件,真,偽)` — チャットの行・リソース操作・計算項目の式で数値を条件分岐する。リソース操作では `[2d6]` の出目と `$1` での再利用も使える（[website/manual/chat-syntax.md](website/manual/chat-syntax.md#条件で値を切り替える)）
- テーブルごとの BGM — テーブル設定で曲を選んでおくと、一覧からそのテーブルを選んだときにジュークボックスで全員に流れる（[website/manual/table-setting.md](website/manual/table-setting.md#テーブルごとの-bgm)）
- マニュアル — 利用ガイドをアプリの隣（`docs/`）に公開し、アプリのメニューに「マニュアル」を追加
- MCPによるAI操作 — okamichiさんの`feat/mcp`（1.50.0ベース）を1.57.1へ移植。独自にシート・チャットパレット・バフの操作を追加し、「AI操作」パネルをドラッグで動かせるよう変更。2026-11-20に独自のMCPサーバー（`tools/mcp-server`）をやめ、上流のAI連携（`tools/axe-mcp`のブリッジ）にフォークの道具を足す形へ移した。v1.91.0で仕掛け・環境エフェクト・天候・扉の設定を上流の汎用の道具に移した（[移行の記録](docs/fork/ai-link-migration.md)）

## v1.99.0で上流の機能に移したもの

- 話し手のパレットを入力欄の下に置く独自の表示をやめ、上流のチャットウィンドウのパレット欄（[website/manual/chat-palette.md](website/manual/chat-palette.md)）を使う。
- ココフォリアモードの「既定は2D、GMが明示したおすすめを優先」は、上流の見え方のおすすめ（`seat-view.ts`の`viewRecommendationOf()`）に載せ直した。GMへの追従の設定は「画面の見かた」の窓に移した。

## v1.91.0で上流の機能に移したもの

- 仕掛け・環境エフェクト・天候・扉の設定には[汎用の道具](website/manual/ai-link-reference.md#仕掛けと扉を押すフォークの道具)を使う。プレイヤーの席から押す`switch_press`と`door_press`は残した。

## v1.85.0で上流の機能に移したもの

- パネルのドックは[画面の端へのドッキング](website/manual/screen.md#panel-dock)を使う。
- テーブルの画像は[敷き絵](website/manual/floor-picture.md)に移行した。フォークの保存XMLとココフォリアの画像パネルも敷き絵に変換する。AI道具は[敷き絵の操作](website/manual/ai-link-reference.md#敷き絵を操作するフォークの道具)を参照。
- `{tcount}`は[対象数](website/manual/chat-syntax.md#ターゲットの数を式に使う)の別名として残した。
- パレットの2段見出しは[小見出し](website/manual/chat-palette.md#subheadings)を使う。
- キャラクター一覧はメニューから上流の「テーブルのキャラクター一覧」パネルを開く。

## 上流から削除したワークフロー

フォークに合わないため削除済み（`git` 履歴に残る）:

- `release.yml` — semantic-release が自分の `main` にリリースコミットを push してしまう
- `deploy.yml` — 上流の AWS S3 / CloudFront 用（Secret を持っていない）
- `docs.yml` — `website/` の VitePress サイトを同じ `github-pages` 環境へ出すのでアプリ配信と衝突

`ci.yml`（Pull Request 時の lint / test / build）は残してある。
