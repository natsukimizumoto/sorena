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
- [x] 安全不変条件の回帰テスト（`npm test` で 13 ファイル / 76 テスト）
- [x] 冪等性 KV の作成と `wrangler.toml` への binding 記入
- [x] **実機確認（ローカル + トンネル）** — Phase1 完成条件 4/4 達成。[`docs/verification-2026-07-30.md`](docs/verification-2026-07-30.md)
- [ ] デプロイ環境での確認（`wrangler deploy` ＋ 安定 URL への自動化差し替え）

### デプロイ前に必要な設定

シークレットを Workers に登録する。ローカルは `.dev.vars`（コミット禁止）。

```bash
npx wrangler secret put NOTION_TOKEN
npx wrangler secret put WEBHOOK_TOKEN
npx wrangler secret put ANTHROPIC_API_KEY
```

`WEBHOOK_TOKEN` は自分で決める秘密文字列（`openssl rand -hex 32`）で、**Notion 自動化の URL の
`?token=` と完全一致させる**。自動化 Webhook には認証機構がないため、これが唯一の防御になる。
検証で外部に出した値は使い回さない。

冪等性用の KV は作成済み（`wrangler.toml` に記入済み）。新しい環境で作り直す場合は:

```bash
npx wrangler kv namespace create IDEMPOTENCY
npx wrangler kv namespace create IDEMPOTENCY --preview
```

binding が無いと `src/index.ts` は `event_id` の重複排除を丸ごとスキップする（無限ループ防止の
本体はステータス値の不一致なので致命ではないが、二重配信の保険が無くなる）。

### ローカルで Notion から受信する（実機確認の手順）

```bash
npm run dev                                      # localhost:8787
cloudflared tunnel --url http://localhost:8787   # 一時的な公開 URL を得る
```

出力された `https://<random>.trycloudflare.com` を Notion 自動化の Webhook URL に設定する。
パスは DB ごとに違う。

- 決定事項DB → `/v1/webhooks/notion/consistency-check?token=<WEBHOOK_TOKEN>`
- 要件DB → `/v1/webhooks/notion/requirement-review?token=<WEBHOOK_TOKEN>`

トンネル URL は cloudflared を再起動するたび変わるため、貼り直しが必要。

## 仕様

| ファイル | 内容 |
|---|---|
| [`docs/requirements-v2.md`](docs/requirements-v2.md) | 要件定義 v2（要件整合性監査 / 要件レビュー / 非機能 / Phase1 スコープ / v2.1 改訂） |
| [`docs/api-notion.md`](docs/api-notion.md) | Notion 連携の API 仕様・ペイロードの罠・DB スキーマ（実測） |
| [`docs/verification-2026-07-30.md`](docs/verification-2026-07-30.md) | 実機検証ログ。Phase1 完成条件の達成状況、実際の監査出力、未検証項目 |

**正は Notion の親ページ「sorena｜議事録・要件管理」配下のページ。** `docs/` はその写しなので、
Notion 側を更新したら `docs/` も更新する。仕様とコードが食い違ったら、まず人に確認する。
