import { describe, it, expect } from "vitest";
import {
  scopeDecisions,
  buildConsistencyMemo,
  deriveConsistencyResult,
  toDecisionSummary,
} from "../src/handlers/consistency-check.js";
import type { NotionPage } from "../src/types/notion.js";
import type { Conflict } from "../src/types/audit.js";

function decisionPage(id: string, level: string | null): NotionPage {
  return {
    object: "page",
    id,
    parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
    url: "",
    properties: {
      タイトル: { type: "title", title: [{ plain_text: `t-${id}` }] },
      ID: { type: "unique_id", unique_id: { prefix: "DEC", number: Number(id.replace(/\D/g, "")) || 0 } },
      決定レベル: level === null ? { type: "select", select: null } : { type: "select", select: { name: level } },
      根拠発言: { type: "rich_text", rich_text: [{ plain_text: `b-${id}` }] },
    },
  };
}

describe("scopeDecisions", () => {
  it("監査対象自身を除外する", () => {
    const all = [decisionPage("1", "要件"), decisionPage("2", "要件")];
    const scoped = scopeDecisions("1", all);
    expect(scoped.map((p) => p.id)).toEqual(["2"]);
  });

  it("方針レベルは件数に関わらず全件確保する", () => {
    const all = [
      decisionPage("t", "要件"),
      ...Array.from({ length: 60 }, (_, i) => decisionPage(`np-${i}`, "要件")),
      decisionPage("policy-1", "方針"),
      decisionPage("policy-2", "方針"),
    ];
    const scoped = scopeDecisions("t", all);
    const ids = scoped.map((p) => p.id);
    // 方針は必ず含まれる
    expect(ids).toContain("policy-1");
    expect(ids).toContain("policy-2");
    // 方針以外は上限（30）に制限される
    const nonPolicyCount = scoped.filter((p) => p.id.startsWith("np-")).length;
    expect(nonPolicyCount).toBe(30);
  });

  it("方針以外が上限以下なら全件残す", () => {
    const all = [decisionPage("t", "方針"), decisionPage("1", "要件"), decisionPage("2", "UI")];
    const scoped = scopeDecisions("t", all);
    expect(scoped).toHaveLength(2);
  });
});

describe("deriveConsistencyResult", () => {
  const mk = (confidence: Conflict["confidence"]): Conflict => ({
    target_id: "DEC-1",
    type: "直接矛盾",
    confidence,
    explanation: "x",
    suggested_question: "q",
  });

  it("高または中があれば矛盾候補あり", () => {
    expect(deriveConsistencyResult([mk("中")])).toBe("矛盾候補あり");
    expect(deriveConsistencyResult([mk("低"), mk("高")])).toBe("矛盾候補あり");
  });

  it("低のみ・空は問題なし", () => {
    expect(deriveConsistencyResult([mk("低")])).toBe("問題なし");
    expect(deriveConsistencyResult([])).toBe("問題なし");
  });
});

describe("buildConsistencyMemo", () => {
  it("DEC-XX（型・確信度）：説明 形式で列挙する", () => {
    const memo = buildConsistencyMemo([
      { target_id: "DEC-2", type: "スコープ超過", confidence: "高", explanation: "外部出力に抵触", suggested_question: "q" },
    ]);
    expect(memo).toBe("DEC-2（スコープ超過・高）：外部出力に抵触");
  });
});

describe("toDecisionSummary", () => {
  it("決定レベル未設定は要件として扱う", () => {
    expect(toDecisionSummary(decisionPage("5", null)).level).toBe("要件");
  });

  it("ID/タイトル/根拠発言を取り出す", () => {
    const s = toDecisionSummary(decisionPage("5", "UI"));
    expect(s.id).toBe("DEC-5");
    expect(s.title).toBe("t-5");
    expect(s.basis).toBe("b-5");
    expect(s.level).toBe("UI");
  });
});
