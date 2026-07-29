import { describe, it, expect } from "vitest";
import { extractJson, AuditFailure } from "../src/lib/anthropic.js";

describe("extractJson", () => {
  it("素の JSON をそのまま返す", () => {
    const s = '{"result":"問題なし","conflicts":[]}';
    expect(JSON.parse(extractJson(s))).toEqual({ result: "問題なし", conflicts: [] });
  });

  it("```json フェンスを剥がす", () => {
    const s = '```json\n{"review_result":"曖昧"}\n```';
    expect(JSON.parse(extractJson(s))).toEqual({ review_result: "曖昧" });
  });

  it("言語指定なしのフェンスも剥がす", () => {
    const s = '```\n{"assumption_count":2}\n```';
    expect(JSON.parse(extractJson(s))).toEqual({ assumption_count: 2 });
  });

  it("前後の散文を除いて JSON 本体を取り出す", () => {
    const s = 'はい、監査結果です:\n{"result":"矛盾候補あり"}\n以上です。';
    expect(JSON.parse(extractJson(s))).toEqual({ result: "矛盾候補あり" });
  });

  it("ネストした JSON でも最後の } まで取れる", () => {
    const s = '{"a":{"b":1},"c":[{"d":2}]}';
    expect(JSON.parse(extractJson(s))).toEqual({ a: { b: 1 }, c: [{ d: 2 }] });
  });
});

describe("AuditFailure", () => {
  it("name が AuditFailure で cause を保持する", () => {
    const cause = new Error("underlying");
    const e = new AuditFailure("失敗", cause);
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("AuditFailure");
    expect(e.cause).toBe(cause);
  });
});
