/**
 * 整合性監査ハンドラ（スケルトン）。
 * 実装は .claude/skills/audit-logic と notion-write に従って埋める。
 *
 * 流れ:
 *   1. ペイロードの properties から決定事項を抽出（notion-props 経由）
 *   2. プロジェクトのリレーションをキーに、同一プロジェクトの決定事項を取得
 *   3. 決定レベルでスコープを絞る（方針は全件確保）
 *   4. LLM で矛盾を判定
 *   5. 整合性チェック結果 / 矛盾メモ を書き戻す（本文は触らない）
 *   失敗時は結果を書き込まない（問題なしにしない）
 */
import type { Env } from "../index.js";
import type { AutomationWebhook } from "../types/notion.js";

export async function handleConsistencyCheck(
  _webhook: AutomationWebhook,
  _env: Env
): Promise<void> {
  // TODO: audit-logic スキルに従って実装
  throw new Error("not implemented");
}
