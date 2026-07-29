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
- [ ] Notion クライアント（読み書き）`src/lib/notion.ts`
- [ ] Anthropic クライアント（リトライ・JSON パース）`src/lib/anthropic.ts`
- [ ] 監査プロンプト `src/prompts/`
- [ ] 整合性監査ハンドラ `src/handlers/consistency-check.ts`
- [ ] 要件レビューハンドラ `src/handlers/requirement-review.ts`
- [ ] 冪等性ストア（KV / Durable Objects）

未実装部分は Claude Code に skill を参照させながら埋めていく。

## 仕様

`docs/` に要件定義（要件整合性監査 / 要件レビュー）と API 仕様を置く想定。
本リポジトリ作成時点の仕様は Notion の親ページ「sorena｜議事録・要件管理」にもある。
