/**
 * 要件レビューハンドラ（スケルトン）。
 * 実装は .claude/skills/audit-logic と notion-write に従って埋める。
 *
 * 流れ:
 *   1. ペイロードの properties から要件（本文・受入条件・回答等）を抽出
 *   2. 関連決定事項・プロジェクト前提を取得
 *   3. 9分類で監査（暗黙の前提の検出が中核）
 *   4. レビュー結果 / コメント / 指摘一覧 / 仮定数 / 実施日時 を書き戻す
 *   5. ステータスを レビュー依頼 → レビュー済み に（成功時のみ）
 *   要件本文・受入条件は絶対に書き換えない。失敗時は結果を書かず問題なしにしない
 */
import type { Env } from "../index.js";
import type { AutomationWebhook } from "../types/notion.js";

export async function handleRequirementReview(
  _webhook: AutomationWebhook,
  _env: Env
): Promise<void> {
  // TODO: audit-logic スキルに従って実装
  throw new Error("not implemented");
}
