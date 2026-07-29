import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/lib/anthropic.js", async (importActual) => {
  const actual = await importActual<typeof import("../src/lib/anthropic.js")>();
  return { ...actual, auditJson: vi.fn() };
});
vi.mock("../src/lib/notion.js", () => ({
  fetchPages: vi.fn(async () => []),
  writeReviewResult: vi.fn(async () => {}),
  writeConsistencyResult: vi.fn(async () => {}),
  fetchProjectDecisions: vi.fn(async () => []),
}));

import { handleConsistencyCheck } from "../src/handlers/consistency-check.js";
import { auditJson, AuditFailure } from "../src/lib/anthropic.js";
import { fetchProjectDecisions, writeConsistencyResult } from "../src/lib/notion.js";
import type { AutomationWebhook, NotionPage } from "../src/types/notion.js";

const env = { NOTION_TOKEN: "n", WEBHOOK_TOKEN: "t", ANTHROPIC_API_KEY: "a" } as any;

function webhook(withProject: boolean): AutomationWebhook {
  const props: Record<string, any> = {
    タイトル: { type: "title", title: [{ plain_text: "対象" }] },
    ID: { type: "unique_id", unique_id: { prefix: "DEC", number: 9 } },
    決定レベル: { type: "select", select: { name: "要件" } },
    根拠発言: { type: "rich_text", rich_text: [{ plain_text: "b" }] },
  };
  if (withProject) {
    props.プロジェクト = { type: "relation", relation: [{ id: "proj-1" }], has_more: false };
  }
  return {
    source: { type: "automation", automation_id: "a", action_id: "ac", event_id: "e", attempt: 1 },
    data: {
      object: "page",
      id: "page-1",
      parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
      url: "",
      properties: props,
    },
  };
}

function otherDecision(): NotionPage {
  return {
    object: "page",
    id: "other-1",
    parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
    url: "",
    properties: {
      タイトル: { type: "title", title: [{ plain_text: "既存" }] },
      ID: { type: "unique_id", unique_id: { prefix: "DEC", number: 1 } },
      決定レベル: { type: "select", select: { name: "要件" } },
      根拠発言: { type: "rich_text", rich_text: [{ plain_text: "x" }] },
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("整合性監査ハンドラの安全パス", () => {
  it("プロジェクト未設定なら取得も書き込みもしない（未チェックのまま）", async () => {
    await handleConsistencyCheck(webhook(false), env);
    expect(fetchProjectDecisions).not.toHaveBeenCalled();
    expect(writeConsistencyResult).not.toHaveBeenCalled();
  });

  it("比較対象ゼロなら LLM を呼ばず問題なしを書く", async () => {
    (fetchProjectDecisions as any).mockResolvedValue([]);
    await handleConsistencyCheck(webhook(true), env);
    expect(auditJson).not.toHaveBeenCalled();
    expect(writeConsistencyResult).toHaveBeenCalledWith("n", "page-1", { result: "問題なし", memo: "" });
  });

  it("監査失敗時は書き込まない（未チェックのまま）", async () => {
    (fetchProjectDecisions as any).mockResolvedValue([otherDecision()]);
    (auditJson as any).mockRejectedValue(new AuditFailure("fail"));
    await handleConsistencyCheck(webhook(true), env);
    expect(auditJson).toHaveBeenCalledTimes(1);
    expect(writeConsistencyResult).not.toHaveBeenCalled();
  });
});
