import { describe, it, expect } from "vitest";
import {
  splitRichText,
  buildConsistencyProperties,
  buildReviewProperties,
} from "../src/lib/notion.js";

describe("splitRichText", () => {
  it("空文字でも1要素を返す（Notion は空 rich_text を許容）", () => {
    expect(splitRichText("")).toEqual([{ text: { content: "" } }]);
  });

  it("2000文字以内はそのまま1チャンク", () => {
    const s = "あ".repeat(2000);
    const r = splitRichText(s);
    expect(r).toHaveLength(1);
    expect(r[0]!.text.content).toHaveLength(2000);
  });

  it("2000文字を超えたら分割する", () => {
    const s = "a".repeat(4500);
    const r = splitRichText(s);
    expect(r).toHaveLength(3); // 2000 + 2000 + 500
    expect(r[0]!.text.content).toHaveLength(2000);
    expect(r[2]!.text.content).toHaveLength(500);
  });
});

describe("buildConsistencyProperties", () => {
  it("整合性チェック結果と矛盾メモだけを構築する", () => {
    const p = buildConsistencyProperties({ result: "矛盾候補あり", memo: "DEC-2（直接矛盾・高）：…" });
    expect(p).toEqual({
      整合性チェック結果: { select: { name: "矛盾候補あり" } },
      矛盾メモ: { rich_text: [{ text: { content: "DEC-2（直接矛盾・高）：…" } }] },
    });
  });
});

describe("buildReviewProperties", () => {
  it("必須プロパティを構築し、本文・受入条件・リレーションを含めない", () => {
    const p = buildReviewProperties({
      reviewResult: "実装不能",
      comment: "総括",
      findings: "【暗黙の前提・致命】…",
      assumptionCount: 1,
      reviewedAt: "2026-07-29T00:00:00.000Z",
    });
    expect(p.レビュー結果).toEqual({ select: { name: "実装不能" } });
    expect(p.仮定数).toEqual({ number: 1 });
    expect(p.レビュー実施日時).toEqual({ date: { start: "2026-07-29T00:00:00.000Z" } });
    // 絶対に書いてはいけないキー
    expect(p).not.toHaveProperty("本文");
    expect(p).not.toHaveProperty("受入条件");
    expect(p).not.toHaveProperty("プロジェクト");
    expect(p).not.toHaveProperty("関連決定事項");
  });

  it("markReviewed 省略時はステータスを進めない（失敗時に問題なし化しない設計）", () => {
    const p = buildReviewProperties({
      reviewResult: "要確認",
      comment: "",
      findings: "",
      assumptionCount: 0,
    });
    expect(p).not.toHaveProperty("ステータス");
  });

  it("markReviewed=true のときだけステータスをレビュー済みにする", () => {
    const p = buildReviewProperties({
      reviewResult: "問題なし",
      comment: "",
      findings: "",
      assumptionCount: 0,
      markReviewed: true,
    });
    expect(p.ステータス).toEqual({ select: { name: "レビュー済み" } });
  });

  it("consistencyResult があれば整合性チェック結果も含める", () => {
    const p = buildReviewProperties({
      reviewResult: "要確認",
      comment: "",
      findings: "",
      assumptionCount: 0,
      consistencyResult: "要確認",
    });
    expect(p.整合性チェック結果).toEqual({ select: { name: "要確認" } });
  });
});
