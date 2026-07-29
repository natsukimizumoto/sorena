import { describe, it, expect } from "vitest";
import { CONSISTENCY_SYSTEM, buildConsistencyUser } from "../src/prompts/consistency.js";
import { REVIEW_SYSTEM, buildReviewUser } from "../src/prompts/review.js";

describe("整合性監査プロンプト", () => {
  it("システムプロンプトに判定基準とJSON限定指示が含まれる", () => {
    expect(CONSISTENCY_SYSTEM).toContain("詳細化とみなし、矛盾として報告しない");
    expect(CONSISTENCY_SYSTEM).toContain("廃止");
    expect(CONSISTENCY_SYSTEM).toContain("JSON のみを返してください");
    // 要件を書かせない
    expect(CONSISTENCY_SYSTEM).toContain("指摘のみを行ってください");
  });

  it("監査対象と既存決定を埋め込む", () => {
    const u = buildConsistencyUser({
      projectContext: "個人情報は外部出力禁止",
      target: { id: "DEC-5", level: "UI", title: "CSV一括出力", basis: "管理者はCSV出力可" },
      existing: [{ id: "DEC-1", level: "方針", title: "外部出力禁止", basis: "個人情報の外部出力は禁止" }],
    });
    expect(u).toContain("ID: DEC-5");
    expect(u).toContain("決定レベル: UI");
    expect(u).toContain("DEC-1（方針）外部出力禁止");
    expect(u).toContain("個人情報は外部出力禁止");
  });

  it("既存決定が空でも成立する", () => {
    const u = buildConsistencyUser({
      projectContext: "",
      target: { id: "DEC-1", level: "方針", title: "t", basis: "b" },
      existing: [],
    });
    expect(u).toContain("（比較対象の決定事項なし）");
    expect(u).toContain("（前提情報なし）");
  });
});

describe("要件レビュープロンプト", () => {
  it("システムプロンプトに9分類・暗黙の前提・JSON限定指示が含まれる", () => {
    expect(REVIEW_SYSTEM).toContain("暗黙の前提");
    expect(REVIEW_SYSTEM).toContain("assumption_count");
    expect(REVIEW_SYSTEM).toContain("JSON のみを返してください");
    expect(REVIEW_SYSTEM).toContain("要件を書き直すことではありません");
  });

  it("要件・未決事項・関連決定を埋め込む", () => {
    const u = buildReviewUser({
      projectContext: "対象は社内利用者",
      requirement: { id: "REQ-1", title: "退会済み表示", kind: "機能要件", body: "適切に扱う", acceptance: "フィルタで表示" },
      openQuestion: { question: "初期状態は?", background: "検索仕様", answer: "非表示", certainty: "中" },
      relatedDecisions: [{ id: "DEC-2", level: "要件", title: "退会非表示", basis: "退会済みは非表示" }],
    });
    expect(u).toContain("ID: REQ-1");
    expect(u).toContain("要件種別: 機能要件");
    expect(u).toContain("質問: 初期状態は?");
    expect(u).toContain("DEC-2（要件）退会非表示");
  });

  it("未決事項なし・関連決定なしでも成立する", () => {
    const u = buildReviewUser({
      projectContext: "",
      requirement: { id: "REQ-9", title: "t", kind: "非機能要件", body: "b", acceptance: "a" },
      relatedDecisions: [],
    });
    expect(u).toContain("（もとになった未決事項なし）");
    expect(u).toContain("（関連決定事項なし）");
  });
});
