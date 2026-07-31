/**
 * 整合性監査ハンドラ。
 * 決定事項DBのレコード作成（整合性チェック結果=未チェック）をトリガーに、
 * 同一プロジェクトの既存決定と突き合わせて矛盾候補を判定し、書き戻す。
 *
 * 流れ（要件定義v2 A / audit-logic スキル）:
 *   1. ペイロードから監査対象の決定事項を抽出（notion-props 経由）
 *   2. プロジェクトのリレーションをキーに同一プロジェクトの決定事項を全件取得
 *   3. 決定レベルでスコープを絞る（方針は全件確保）＋自分自身を除外
 *   4. LLM で矛盾を判定（比較対象が無ければ LLM を呼ばず「問題なし」）
 *   5. 整合性チェック結果 / 矛盾メモ を書き戻す（本文は触らない）
 *
 * 失敗時（AuditFailure 等）は結果を書き込まない。未チェックのまま残し「問題なし」にしない。
 */
import type { Env } from "../index.js";
import type { AutomationWebhook, NotionPage } from "../types/notion.js";
import type { Conflict, ConsistencyResult, DecisionSummary } from "../types/audit.js";
import { text, select, uniqueId, relationIds } from "../lib/notion-props.js";
import { fetchProjectDecisions, writeConsistencyResult } from "../lib/notion.js";
import { auditJson, AuditFailure } from "../lib/anthropic.js";
import { CONSISTENCY_SYSTEM, buildConsistencyUser } from "../prompts/consistency.js";

/** 方針を無条件確保しつつ比較対象を絞る（残りが多いときの上限）。真の類似度絞り込みは Phase2。 */
const NON_POLICY_LIMIT = 50;
const NON_POLICY_TOP_N = 30;

/** 決定事項ページ → プロンプト用の要約。決定レベル未設定は「要件」として扱う（v2 C-1） */
export function toDecisionSummary(page: NotionPage): DecisionSummary {
  return {
    id: uniqueId(page, "ID") ?? page.id,
    level: select(page, "決定レベル") ?? "要件",
    title: text(page, "タイトル"),
    basis: text(page, "根拠発言"),
  };
}

/**
 * 比較対象を絞る（純粋関数・テスト対象）。
 * - 監査対象自身（同一ページID）は除外
 * - 決定レベル=方針 は全件確保
 * - 方針以外が NON_POLICY_LIMIT 件を超える場合は先頭 NON_POLICY_TOP_N 件に制限
 *   （本来はベクトル類似度で上位N件。埋め込み導入は Phase2 候補）
 */
export function scopeDecisions(targetPageId: string, all: NotionPage[]): NotionPage[] {
  const others = all.filter((p) => p.id !== targetPageId);
  const policy = others.filter((p) => select(p, "決定レベル") === "方針");
  const nonPolicy = others.filter((p) => select(p, "決定レベル") !== "方針");
  const scopedNonPolicy =
    nonPolicy.length > NON_POLICY_LIMIT ? nonPolicy.slice(0, NON_POLICY_TOP_N) : nonPolicy;
  return [...policy, ...scopedNonPolicy];
}

/** 矛盾メモ本文を組み立てる（純粋関数）。低確信度も参考として残す */
export function buildConsistencyMemo(conflicts: Conflict[]): string {
  return conflicts
    .map((c) => `${c.target_id}（${c.type}・${c.confidence}）：${c.explanation}`)
    .join("\n");
}

/** 書き戻す結果を導出（純粋関数）。高・中があれば矛盾候補あり、低のみ/無しは問題なし */
export function deriveConsistencyResult(conflicts: Conflict[]): "問題なし" | "矛盾候補あり" {
  const hasFlag = conflicts.some((c) => c.confidence === "高" || c.confidence === "中");
  return hasFlag ? "矛盾候補あり" : "問題なし";
}

export async function handleConsistencyCheck(webhook: AutomationWebhook, env: Env): Promise<void> {
  const page = webhook.data;
  // 段階ごとの所要時間を測る（waitUntil の実行時間上限に対する余裕を把握するため）
  const t0 = Date.now();
  let tFetched = t0;
  let tAudited = t0;
  try {
    // 先頭 1 件しか使わないため、relation の 25 件打ち切り（has_more）の影響を受けない
    const projectIds = relationIds(page, "プロジェクト");
    const projectId = projectIds[0];
    if (!projectId) {
      // プロジェクト未紐付けでは同一プロジェクトの決定を絞れない。監査せず未チェックのまま残す
      console.warn("[consistency] プロジェクト未設定のためスキップ", { pageId: page.id });
      return;
    }

    const decisionsDbId = page.parent.database_id;
    const all = await fetchProjectDecisions(env.NOTION_TOKEN, decisionsDbId, projectId);
    const scoped = scopeDecisions(page.id, all);
    tFetched = Date.now();

    // 比較対象が無ければ矛盾は生じ得ない。LLM を呼ばず問題なしを書く（未監査ではない）
    if (scoped.length === 0) {
      await writeConsistencyResult(env.NOTION_TOKEN, page.id, { result: "問題なし", memo: "" });
      return;
    }

    const user = buildConsistencyUser({
      projectContext: "", // プロジェクト前提の本文取得は Phase2（Webhookでは届かない）
      target: toDecisionSummary(page),
      existing: scoped.map(toDecisionSummary),
    });

    const audit = await auditJson<ConsistencyResult>(
      env.ANTHROPIC_API_KEY,
      CONSISTENCY_SYSTEM,
      user,
      { label: "consistency" }
    );
    tAudited = Date.now();
    const conflicts = Array.isArray(audit.conflicts) ? audit.conflicts : [];

    await writeConsistencyResult(env.NOTION_TOKEN, page.id, {
      result: deriveConsistencyResult(conflicts),
      memo: buildConsistencyMemo(conflicts),
    });

    console.log("[consistency] 完了", {
      pageId: page.id,
      totalMs: Date.now() - t0,
      fetchMs: tFetched - t0,
      auditMs: tAudited - tFetched,
      writeMs: Date.now() - tAudited,
      compared: scoped.length,
      conflicts: conflicts.length,
    });
  } catch (err) {
    // 監査失敗時は結果を書かない（未チェックのまま。問題なしにしない）
    if (err instanceof AuditFailure) {
      console.error("[consistency] 監査失敗のため結果を書き込まない", {
        pageId: page.id,
        totalMs: Date.now() - t0,
      });
    } else {
      // reason は lib 側で整形済みのメッセージ（トークンは含めない）。原因追跡のために残す
      console.error("[consistency] 予期しないエラー", {
        pageId: page.id,
        totalMs: Date.now() - t0,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }
}
