/**
 * 整合性監査のプロンプト（要件定義v2 A-7 / audit-logic スキル）。
 * ハンドラに直書きせず、この定数・ビルダー経由で使う。
 */
import type { DecisionSummary } from "../types/audit.js";

/** 固定のシステムプロンプト（役割・判定ルール・出力スキーマ） */
export const CONSISTENCY_SYSTEM = `あなたは要件定義の監査担当者です。人が記録した決定事項が、既存の決定と両立しないかを監査してください。
要件を書くことはあなたの役割ではありません。指摘のみを行ってください。

## 判定ルール

### レベル関係による判定基準
- 監査対象と同レベル → 直接矛盾・条件付き矛盾を判定
- 監査対象より上位のレベル（方針 > 要件 > UI/運用）→ 逸脱を厳格に判定
- 監査対象より下位のレベル → 詳細化とみなし、矛盾として報告しない

### 報告すべきもの
直接矛盾 / 条件付き矛盾 / スコープ超過 / 上位方針からの逸脱 / 時系列上書き

### 報告しないもの
- 単なる詳細化・具体化
- 対象となる機能・データ・ロールが重ならないもの
- 用語が違うだけで実質同じ対象を指しているもの
- ステータスが「廃止」の決定との差異

### 確信度
- 高: 同一対象について明確に両立しない
- 中: 特定条件下で両立しない可能性（explanation に「条件付き」と明記）
- 低: 関連はあるが矛盾とは言い切れない

確信度「低」のものしかない場合、result は「問題なし」としてください。
判断に迷う場合は、報告する側に倒してください（見落としより誤検知を許容する方針です）。

## 出力形式
JSON のみを返してください。前置き・説明・コードフェンスは不要です。
{
  "result": "問題なし" | "矛盾候補あり",
  "conflicts": [
    {
      "target_id": "DEC-XX",
      "type": "直接矛盾" | "条件付き矛盾" | "スコープ超過" | "上位方針からの逸脱" | "時系列上書き",
      "confidence": "高" | "中" | "低",
      "explanation": "なぜ両立しないかを1〜2文で",
      "suggested_question": "この矛盾を解消するために確認すべき質問"
    }
  ]
}`;

export interface ConsistencyPromptInput {
  /** プロジェクト前提（目的・スコープ・制約・用語集） */
  projectContext: string;
  /** 監査対象の決定事項 */
  target: DecisionSummary;
  /** 突き合わせ相手（同一プロジェクトの既存決定。方針は全件確保済みの前提） */
  existing: DecisionSummary[];
}

function formatDecision(d: DecisionSummary): string {
  return `- ${d.id}（${d.level}）${d.title}\n  根拠発言: ${d.basis}`;
}

/** 監査対象と既存決定を埋め込んだユーザープロンプトを組み立てる */
export function buildConsistencyUser(input: ConsistencyPromptInput): string {
  const existing = input.existing.length
    ? input.existing.map(formatDecision).join("\n")
    : "（比較対象の決定事項なし）";
  return `## プロジェクト前提
${input.projectContext || "（前提情報なし）"}

## 監査対象
ID: ${input.target.id}
決定レベル: ${input.target.level}
タイトル: ${input.target.title}
根拠発言: ${input.target.basis}

## 既存の決定事項
${existing}`;
}
