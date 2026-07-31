/**
 * 要件レビューハンドラ。
 * 要件DBのステータス「レビュー依頼」をトリガーに、9分類で監査し結果を書き戻す。
 * 完了時はステータスを レビュー依頼 → レビュー済み に進める（v2 F-1）。
 *
 * 流れ（要件定義v2 B / audit-logic スキル）:
 *   1. ペイロードから要件（本文・受入条件・要件種別）を抽出
 *   2. もとになった未決事項・関連決定事項・プロジェクト前提を Notion API で取得
 *   3. 9分類で監査（暗黙の前提の検出が中核）
 *   4. レビュー結果 / コメント / 指摘一覧 / 仮定数 / 実施日時 を書き戻し、ステータスを進める
 *
 * 要件本文・受入条件は絶対に書き換えない。
 * 失敗時は結果を書かず、ステータスも レビュー依頼 のまま残す（問題なしにしない）。
 */
import type { Env } from "../index.js";
import type { AutomationWebhook, NotionPage } from "../types/notion.js";
import type { Finding, ReviewResult } from "../types/audit.js";
import { text, select, uniqueId, relationIds } from "../lib/notion-props.js";
import { fetchPages, resolveRelationIds, writeReviewResult } from "../lib/notion.js";
import { auditJson, AuditFailure } from "../lib/anthropic.js";
import { REVIEW_SYSTEM, buildReviewUser } from "../prompts/review.js";
import { toDecisionSummary } from "./consistency-check.js";

/** レビュー結果の優先順位（低→高） */
const RESULT_ORDER = ["問題なし", "曖昧", "条件不足", "前提不足", "要確認", "実装不能"] as const;
type ReviewResultValue = (typeof RESULT_ORDER)[number];

function rank(r: string): number {
  const i = RESULT_ORDER.indexOf(r as ReviewResultValue);
  return i >= 0 ? i : 0;
}

/**
 * 書き戻すレビュー結果を導出（純粋関数）。
 * LLM の分類判定を尊重しつつ、安全側の下限を強制する:
 *   - 致命が1件でも → 実装不能
 *   - 関連決定に矛盾候補あり → 要確認以上
 *   - 重要が1件でも → 問題なし にはしない（最低でも曖昧以上）
 * 最終結果は「LLM の結果」と「下限」の優先度の高い方。
 */
export function deriveReviewResult(
  llmResult: string,
  findings: Finding[],
  hasConsistencyFlag: boolean
): ReviewResultValue {
  let floor = 0;
  if (findings.some((f) => f.severity === "致命")) {
    floor = rank("実装不能");
  } else {
    if (hasConsistencyFlag) floor = Math.max(floor, rank("要確認"));
    if (findings.some((f) => f.severity === "重要")) floor = Math.max(floor, rank("曖昧"));
  }
  return RESULT_ORDER[Math.max(rank(llmResult), floor)]!;
}

/** レビュー指摘一覧の本文（純粋関数）。v2 B-7 の形式 */
export function buildFindingsText(findings: Finding[]): string {
  return findings
    .map((f) => `【${f.category}・${f.severity}】${f.quote} → ${f.issue} ／ ${f.suggested_question}`)
    .join("\n");
}

/** 「暗黙の前提」の検出件数（純粋関数）。LLM の自己申告ではなく findings から数える */
export function countAssumptions(findings: Finding[]): number {
  return findings.filter((f) => f.category.includes("暗黙の前提")).length;
}

/** 関連決定事項に「矛盾候補あり」が含まれるか（#8 が書いた整合性チェック結果を読む） */
export function hasConsistencyFlag(decisionPages: NotionPage[]): boolean {
  return decisionPages.some((p) => select(p, "整合性チェック結果") === "矛盾候補あり");
}

/** プロジェクト前提ページからプロンプト用の前提文を組み立てる（本文のロール/用語集は Phase2） */
export function buildProjectContext(page: NotionPage | undefined): string {
  if (!page) return "";
  const fields: Array<[string, string]> = [
    ["目的", text(page, "目的")],
    ["対象ユーザー", text(page, "対象ユーザー")],
    ["スコープ", text(page, "スコープ")],
    ["制約", text(page, "制約")],
  ];
  return fields
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

export async function handleRequirementReview(webhook: AutomationWebhook, env: Env): Promise<void> {
  const page = webhook.data;
  // 段階ごとの所要時間を測る。Workers の waitUntil には実行時間の上限があり、
  // 超えるとログを残さず打ち切られるため、どこで時間を使っているかを押さえる
  const t0 = Date.now();
  let tFetched = t0;
  let tAudited = t0;
  try {
    // 安全ガード: 実際のトリガーはレビュー依頼。想定外の状態では監査しない
    if (select(page, "ステータス") !== "レビュー依頼") {
      console.warn("[review] ステータスがレビュー依頼でないためスキップ", { pageId: page.id });
      return;
    }

    // リレーション先を取得（未決事項・関連決定事項・プロジェクト前提）
    // 関連決定事項は 25 件を超えると has_more:true で打ち切られる。矛盾候補の見落としに
    // 直結するので取りこぼさず解決する。未決事項・プロジェクトは先頭 1 件しか使わないため
    // 打ち切りの影響を受けない（ペイロードの値をそのまま使う）。
    const oqIds = relationIds(page, "もとになった未決事項");
    const projectIds = relationIds(page, "プロジェクト");
    const decisionIds = await resolveRelationIds(env.NOTION_TOKEN, page, "関連決定事項");

    const [oqPages, decisionPages, projectPages] = await Promise.all([
      oqIds.length ? fetchPages(env.NOTION_TOKEN, oqIds.slice(0, 1)) : Promise.resolve([]),
      decisionIds.length ? fetchPages(env.NOTION_TOKEN, decisionIds) : Promise.resolve([]),
      projectIds.length ? fetchPages(env.NOTION_TOKEN, projectIds.slice(0, 1)) : Promise.resolve([]),
    ]);

    tFetched = Date.now();

    const oqPage = oqPages[0];
    const user = buildReviewUser({
      projectContext: buildProjectContext(projectPages[0]),
      requirement: {
        id: uniqueId(page, "ID") ?? page.id,
        title: text(page, "タイトル"),
        kind: select(page, "要件種別") ?? "",
        body: text(page, "本文"),
        acceptance: text(page, "受入条件"),
      },
      openQuestion: oqPage
        ? {
            question: text(oqPage, "質問"),
            background: text(oqPage, "背景"),
            answer: text(oqPage, "回答内容"),
            certainty: select(oqPage, "確定度") ?? "",
          }
        : undefined,
      relatedDecisions: decisionPages.map(toDecisionSummary),
    });

    // モデル・effort は既定（claude-opus-5 / medium）を使う。
    //
    // 2026-07-31 の本番実測で、速度を優先した設定はいずれも品質を損なうことが分かった。
    //   claude-opus-5 / low    … 27.8秒。判定が下振れ（実装不能→前提不足）、指摘 12→9件
    //   claude-sonnet-5 / medium … 23.8秒。9分類外の分類名を作り countAssumptions() が
    //                              拾えず仮定数が過少になった（D-4 の最重要指標を損なう）
    // 監査の価値は指摘の質そのものなので、実行時間の制約は設定ではなく構成で解決する。
    // Webhook 受信時ではなく Cron（scheduled）から実行することで waitUntil の上限を外した。
    const audit = await auditJson<ReviewResult>(env.ANTHROPIC_API_KEY, REVIEW_SYSTEM, user, {
      label: "review",
    });
    tAudited = Date.now();

    const findings = Array.isArray(audit.findings) ? audit.findings : [];
    const consistencyFlag = hasConsistencyFlag(decisionPages);
    const reviewResult = deriveReviewResult(audit.review_result, findings, consistencyFlag);

    await writeReviewResult(env.NOTION_TOKEN, page.id, {
      reviewResult,
      comment: audit.summary ?? "",
      findings: buildFindingsText(findings),
      assumptionCount: countAssumptions(findings),
      consistencyResult: consistencyFlag ? "要確認" : "問題なし",
      markReviewed: true, // 成功時のみステータスを進める
    });

    console.log("[review] 完了", {
      pageId: page.id,
      totalMs: Date.now() - t0,
      fetchMs: tFetched - t0,
      auditMs: tAudited - tFetched,
      writeMs: Date.now() - tAudited,
      findings: findings.length,
      result: reviewResult,
    });
  } catch (err) {
    // 監査失敗時は結果を書かず、ステータスも レビュー依頼 のまま残す（問題なしにしない）
    if (err instanceof AuditFailure) {
      console.error("[review] 監査失敗のため結果を書き込まない", {
        pageId: page.id,
        totalMs: Date.now() - t0,
      });
    } else {
      // reason は lib 側で整形済みのメッセージ（トークンは含めない）。原因追跡のために残す
      console.error("[review] 予期しないエラー", {
        pageId: page.id,
        totalMs: Date.now() - t0,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }
}
