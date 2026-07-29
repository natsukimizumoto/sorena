/**
 * 監査結果の型（LLM が返す JSON のスキーマ）。
 * audit-logic スキルおよび要件定義v2 A-7 / B-6 に一致させる。
 * 生成された値の検証は呼び出し側（ハンドラ）で行う。
 */

// ---- 整合性監査 -------------------------------------------------------------

export type ConflictType =
  | "直接矛盾"
  | "条件付き矛盾"
  | "スコープ超過"
  | "上位方針からの逸脱"
  | "時系列上書き";

export type Confidence = "高" | "中" | "低";

export interface Conflict {
  /** 突き合わせ相手の決定事項 ID（DEC-XX） */
  target_id: string;
  type: ConflictType;
  confidence: Confidence;
  /** なぜ両立しないか（1〜2文） */
  explanation: string;
  /** 矛盾を解消するために確認すべき質問 */
  suggested_question: string;
}

export interface ConsistencyResult {
  result: "問題なし" | "矛盾候補あり";
  conflicts: Conflict[];
}

// ---- 要件レビュー -----------------------------------------------------------

export type Severity = "致命" | "重要" | "軽微";

/** 9分類。LLM 出力の揺れを許容するため実体は string だが、想定値を列挙しておく */
export type ReviewCategory =
  | "曖昧な表現"
  | "複数解釈"
  | "粒度不足"
  | "前提不足"
  | "入力条件不足"
  | "権限不足"
  | "例外ケース不足"
  | "受入条件不足"
  | "暗黙の前提";

export interface Finding {
  /** 9分類のいずれか */
  category: string;
  severity: Severity;
  /** 本文中の該当箇所（原文引用） */
  quote: string;
  /** 何が問題か（1〜2文） */
  issue: string;
  /** この点を解消するために確認すべき質問 */
  suggested_question: string;
}

export interface ReviewResult {
  review_result: "問題なし" | "曖昧" | "条件不足" | "前提不足" | "要確認" | "実装不能";
  /** 総括（2〜3文） */
  summary: string;
  findings: Finding[];
  /** category が「暗黙の前提」である指摘の件数 */
  assumption_count: number;
}

// ---- プロンプト構築の共有型 -------------------------------------------------

/** プロンプトに渡す決定事項の要約（整合性監査・要件レビューの両方で使う） */
export interface DecisionSummary {
  /** DEC-XX 形式 */
  id: string;
  /** 方針 | 要件 | UI | 運用 */
  level: string;
  title: string;
  /** 根拠発言 */
  basis: string;
}
