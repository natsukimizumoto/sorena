import { describe, it, expect, vi, beforeEach } from "vitest";

// LLM は差し替え（AuditFailure は本物のクラスを使い instanceof を成立させる）
vi.mock("../src/lib/anthropic.js", async (importActual) => {
  const actual = await importActual<typeof import("../src/lib/anthropic.js")>();
  return { ...actual, auditJson: vi.fn() };
});
// Notion 書き込みはスパイに差し替え（ネットワークを叩かない）
vi.mock("../src/lib/notion.js", () => ({
  fetchPages: vi.fn(async () => []),
  writeReviewResult: vi.fn(async () => {}),
  writeConsistencyResult: vi.fn(async () => {}),
  fetchProjectDecisions: vi.fn(async () => []),
  resolveRelationIds: vi.fn(async () => []),
}));

import { handleRequirementReview } from "../src/handlers/requirement-review.js";
import { auditJson, AuditFailure } from "../src/lib/anthropic.js";
import { writeReviewResult, resolveRelationIds } from "../src/lib/notion.js";
import type { AutomationWebhook } from "../src/types/notion.js";

const env = { NOTION_TOKEN: "n", WEBHOOK_TOKEN: "t", ANTHROPIC_API_KEY: "a" } as any;

function webhook(status: string): AutomationWebhook {
  return {
    source: { type: "automation", automation_id: "a", action_id: "ac", event_id: "e", attempt: 1 },
    data: {
      object: "page",
      id: "page-1",
      parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
      url: "",
      properties: {
        ステータス: { type: "select", select: { name: status } },
        タイトル: { type: "title", title: [{ plain_text: "t" }] },
        ID: { type: "unique_id", unique_id: { prefix: "REQ", number: 1 } },
        本文: { type: "rich_text", rich_text: [{ plain_text: "適切に扱う" }] },
        受入条件: { type: "rich_text", rich_text: [{ plain_text: "a" }] },
        要件種別: { type: "select", select: { name: "機能要件" } },
      },
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("要件レビューハンドラの安全パス", () => {
  it("監査失敗(AuditFailure)時は書き込まない（問題なしにしない・ステータス据え置き）", async () => {
    (auditJson as any).mockRejectedValue(new AuditFailure("fail"));
    await handleRequirementReview(webhook("レビュー依頼"), env);
    expect(writeReviewResult).not.toHaveBeenCalled();
  });

  it("成功時は markReviewed=true で書き戻す", async () => {
    (auditJson as any).mockResolvedValue({
      review_result: "問題なし",
      summary: "ok",
      findings: [],
      assumption_count: 0,
    });
    await handleRequirementReview(webhook("レビュー依頼"), env);
    expect(writeReviewResult).toHaveBeenCalledTimes(1);
    expect(writeReviewResult).toHaveBeenCalledWith(
      "n",
      "page-1",
      expect.objectContaining({ markReviewed: true })
    );
  });

  it("ステータスがレビュー依頼でなければ監査も書き込みもしない", async () => {
    await handleRequirementReview(webhook("下書き"), env);
    expect(auditJson).not.toHaveBeenCalled();
    expect(writeReviewResult).not.toHaveBeenCalled();
  });

  it("関連決定事項を解決できないときは監査も書き込みもしない（不完全な比較対象で判定しない）", async () => {
    (resolveRelationIds as any).mockRejectedValue(new Error("relation 補完取得に失敗"));
    await handleRequirementReview(webhook("レビュー依頼"), env);
    expect(auditJson).not.toHaveBeenCalled();
    expect(writeReviewResult).not.toHaveBeenCalled();
  });
});
