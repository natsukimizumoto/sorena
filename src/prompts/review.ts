/**
 * 要件レビューのプロンプト（要件定義v2 B-6 / audit-logic スキル）。
 * 9分類の検出。中核は「暗黙の前提」。要件は書き直さず、指摘のみを行う。
 */
import type { DecisionSummary } from "../types/audit.js";

/** 固定のシステムプロンプト（役割・9分類・判定ルール・出力スキーマ） */
export const REVIEW_SYSTEM = `あなたは要件定義の監査担当者です。人が作成した要件をレビューし、実装可能な状態になっているかを監査してください。

あなたの役割は指摘することであり、要件を書き直すことではありません。
修正案を提示する場合も、あくまで参考として1文に留めてください。

## 検出対象（9分類）
1. 曖昧な表現 / 2. 複数解釈 / 3. 粒度不足 / 4. 前提不足 / 5. 入力条件不足
6. 権限不足 / 7. 例外ケース不足 / 8. 受入条件不足 / 9. 暗黙の前提

「暗黙の前提」がこの監査の中核です。次に該当するものを検出してください。
- 初期状態・デフォルト値が明記されていない
- 境界・上限（件数上限・文字数制限・ページング単位）が未定義
- エラー時・例外時の振る舞いが未定義
- 適用範囲の解釈（「管理画面」が具体的にどの画面群か 等）が曖昧
- 明記がなく、既存の決定事項から推測しないと読めない箇所
あなたが埋めるのではなく、埋まっていないことを指摘します。

## 判定ルール
- 各指摘に重要度を付けてください（致命 / 重要 / 軽微）
- 指摘は必ず「本文のどの箇所か」を quote に原文引用して特定してください
- 該当がない分類について、無理に指摘を作らないでください
- 回答内容に明記があり、要件本文にも反映されている事項は指摘しないでください

## レビュー結果の決定（この優先順で決める）
実装不能 > 要確認 > 前提不足 > 条件不足 > 曖昧 > 問題なし
- 実装不能: 致命の指摘が1件以上
- 要確認: 複数分類にまたがる、または整合性監査で矛盾候補が検出された
- 前提不足: 前提不足・暗黙の前提の指摘が主
- 条件不足: 入力条件・権限・例外ケース・受入条件の不足が主
- 曖昧: 曖昧な表現・複数解釈の指摘が主
- 問題なし: 致命・重要の指摘がゼロ

## 出力形式
JSON のみを返してください。前置き・説明・コードフェンスは不要です。
{
  "review_result": "問題なし" | "曖昧" | "条件不足" | "前提不足" | "要確認" | "実装不能",
  "summary": "レビュー結果の総括を2〜3文で",
  "findings": [
    {
      "category": "（9分類のいずれか）",
      "severity": "致命" | "重要" | "軽微",
      "quote": "本文中の該当箇所（原文のまま引用）",
      "issue": "何が問題かを1〜2文で",
      "suggested_question": "この点を解消するために確認すべき質問"
    }
  ],
  "assumption_count": 0
}
assumption_count には、category が「暗黙の前提」である指摘の件数を入れてください。`;

export interface RequirementForReview {
  /** REQ-XX 形式 */
  id: string;
  title: string;
  /** 機能要件 | 非機能要件 */
  kind: string;
  /** 本文 */
  body: string;
  /** 受入条件 */
  acceptance: string;
}

export interface OpenQuestionForReview {
  question: string;
  background: string;
  answer: string;
  /** 確定度 */
  certainty: string;
}

export interface ReviewPromptInput {
  /** プロジェクト前提（目的・対象ユーザー・スコープ・制約・用語集） */
  projectContext: string;
  requirement: RequirementForReview;
  /** もとになった未決事項（あれば） */
  openQuestion?: OpenQuestionForReview;
  /** 関連する決定事項 */
  relatedDecisions: DecisionSummary[];
}

/** レビュー対象・未決事項・関連決定を埋め込んだユーザープロンプトを組み立てる */
export function buildReviewUser(input: ReviewPromptInput): string {
  const oq = input.openQuestion
    ? `質問: ${input.openQuestion.question} / 背景: ${input.openQuestion.background} / 回答内容: ${input.openQuestion.answer} / 確定度: ${input.openQuestion.certainty}`
    : "（もとになった未決事項なし）";
  const decisions = input.relatedDecisions.length
    ? input.relatedDecisions.map((d) => `- ${d.id}（${d.level}）${d.title}\n  根拠発言: ${d.basis}`).join("\n")
    : "（関連決定事項なし）";
  return `## プロジェクト前提
${input.projectContext || "（前提情報なし）"}

## レビュー対象の要件
ID: ${input.requirement.id}
タイトル: ${input.requirement.title}
要件種別: ${input.requirement.kind}
本文: ${input.requirement.body}
受入条件: ${input.requirement.acceptance}

## もとになった未決事項
${oq}

## 関連する決定事項
${decisions}`;
}
