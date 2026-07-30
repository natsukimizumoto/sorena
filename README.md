# sorena

要件監査 AI。Notion に人が書いた要件・決定事項を読み、矛盾・曖昧さ・不足を指摘して Notion に書き戻す。要件を生成するプロダクトではない。

Stack: TypeScript + Hono + Cloudflare Workers

## Claude Code での始め方

このリポジトリは Claude Code のハーネス（`.claude/`）を同梱している。VS Code でフォルダを開き、Claude Code を起動すれば、ルール・skill・agent・フックが自動的に効く。

```bash
npm install
cp .dev.vars.example .dev.vars   # シークレットを埋める（.dev.vars はコミットしない）
npm run typecheck
npm test
npm run dev                      # wrangler dev でローカル起動
```

## ハーネス構成（.claude/）

| ファイル | 役割 |
|---|---|
| `CLAUDE.md` | プロジェクト憲法。やること・**やらないこと**（要件を書かない／監査失敗を問題なしにしない／無限ループを生まない／秘密を漏らさない） |
| `settings.json` | ツール実行権限（allow/deny）とフックの登録 |
| `skills/notion-write/` | 監査結果を Notion に書き戻すワークフロー |
| `skills/audit-logic/` | 整合性監査・要件レビューの判定ロジックとプロンプト |
| `agents/payload-verifier.md` | Notion ペイロードのパース検証専門エージェント |
| `agents/safety-reviewer.md` | 設計思想・安全制約の違反監査エージェント |
| `hooks/guard-secrets.mjs` | 秘密情報の直書きをブロック（PreToolUse） |
| `hooks/guard-no-requirement-writes.mjs` | 要件本文への書き込みをブロック（PreToolUse） |
| `hooks/run-typecheck.mjs` | 編集後に型チェック（PostToolUse） |

### ハーネスを使うメリット

- **事故を機械的に止める** — 「要件を書き換える」「秘密を直書きする」といった、レビューで見落としがちな設計違反を、フックがコミット前に強制的にブロックする。人間のレビュー頼みにしない
- **文脈を毎回渡さなくていい** — Notion ペイロードの罠（date:null など）や書き戻しの制約を skill にまとめてあるので、都度説明しなくても Claude が正しい前提で動く
- **専門レビューを分離** — パース検証と安全監査をサブエージェントに切り出し、メインの実装から独立して呼べる。責務が混ざらない
- **仕様と実装のズレを縮める** — CLAUDE.md が唯一の憲法として機能し、迷ったときの判断基準が一つに定まる

## 実装状況

- [x] ハーネス一式（CLAUDE.md / settings / skills / agents / hooks）
- [x] Notion ペイロードの型とパーサ（`src/lib/notion-props.ts`）＋テスト
- [x] Webhook 受信・トークン検証・ルーティングの骨格
- [x] Notion クライアント（読み書き・relation の has_more 補完）`src/lib/notion.ts`
- [x] Anthropic クライアント（リトライ・JSON パース）`src/lib/anthropic.ts`
- [x] 監査プロンプト `src/prompts/`
- [x] 整合性監査ハンドラ `src/handlers/consistency-check.ts`
- [x] 要件レビューハンドラ `src/handlers/requirement-review.ts`
- [x] 冪等性ストア（Workers KV・`src/lib/verify.ts`）
- [x] 安全不変条件の回帰テスト（`npm test` で 12 ファイル / 72 テスト）
- [ ] KV namespace の作成と `wrangler.toml` への binding 記入（未設定だと重複排除がスキップされる）
- [ ] 実機確認: webhook.site で受信確認 → ステージング DB で書き戻し確認

### デプロイ前に必要な設定

冪等性用の KV を作り、`wrangler.toml` に binding を書く。未設定のままだと `src/index.ts` が
`event_id` の重複排除を丸ごとスキップする（無限ループ防止の本体はステータス値の不一致なので
致命ではないが、二重配信の保険が無くなる）。

```bash
npx wrangler kv namespace create IDEMPOTENCY
npx wrangler kv namespace create IDEMPOTENCY --preview
```

```toml
# wrangler.toml
[[kv_namespaces]]
binding = "IDEMPOTENCY"
id = "<上のコマンドが出力した id>"
preview_id = "<--preview で出力された id>"
```

シークレット（`NOTION_TOKEN` / `WEBHOOK_TOKEN` / `ANTHROPIC_API_KEY`）は
`npx wrangler secret put <名前>` で設定する。ローカルは `.dev.vars`。

## 仕様

| ファイル | 内容 |
|---|---|
| [`docs/requirements-v2.md`](docs/requirements-v2.md) | 要件定義 v2（要件整合性監査 / 要件レビュー / 非機能 / Phase1 スコープ / v2.1 改訂） |
| [`docs/api-notion.md`](docs/api-notion.md) | Notion 連携の API 仕様・ペイロードの罠・DB スキーマ（実測） |

**正は Notion の親ページ「sorena｜議事録・要件管理」配下のページ。** `docs/` はその写しなので、
Notion 側を更新したら `docs/` も更新する。仕様とコードが食い違ったら、まず人に確認する。
