import { describe, it, expect } from "vitest";
import {
  deriveReviewResult,
  buildFindingsText,
  countAssumptions,
  hasConsistencyFlag,
  buildProjectContext,
} from "../src/handlers/requirement-review.js";
import type { NotionPage } from "../src/types/notion.js";
import type { Finding } from "../src/types/audit.js";

function finding(category: string, severity: Finding["severity"]): Finding {
  return { category, severity, quote: "q", issue: "i", suggested_question: "sq" };
}

describe("deriveReviewResult", () => {
  it("致命が1件でもあれば実装不能（LLMがそれ未満でも上書き）", () => {
    expect(deriveReviewResult("曖昧", [finding("権限不足", "致命")], false)).toBe("実装不能");
  });

  it("関連決定に矛盾候補ありなら要確認以上に引き上げる", () => {
    expect(deriveReviewResult("曖昧", [finding("曖昧な表現", "軽微")], true)).toBe("要確認");
  });

  it("重要があれば問題なしにはしない（最低でも曖昧）", () => {
    expect(deriveReviewResult("問題なし", [finding("前提不足", "重要")], false)).toBe("曖昧");
  });

  it("LLMの分類結果が下限より高ければ尊重する", () => {
    expect(deriveReviewResult("前提不足", [finding("暗黙の前提", "重要")], false)).toBe("前提不足");
  });

  it("指摘なし・フラグなしは問題なし", () => {
    expect(deriveReviewResult("問題なし", [], false)).toBe("問題なし");
  });
});

describe("countAssumptions", () => {
  it("暗黙の前提の件数だけ数える", () => {
    const fs = [finding("暗黙の前提", "重要"), finding("曖昧な表現", "軽微"), finding("暗黙の前提", "致命")];
    expect(countAssumptions(fs)).toBe(2);
  });
});

describe("buildFindingsText", () => {
  it("【分類・重要度】引用 → 指摘 ／ 質問 形式で列挙する", () => {
    const t = buildFindingsText([
      { category: "暗黙の前提", severity: "致命", quote: "適切に扱う", issue: "初期状態が不明", suggested_question: "初期状態は？" },
    ]);
    expect(t).toBe("【暗黙の前提・致命】適切に扱う → 初期状態が不明 ／ 初期状態は？");
  });
});

describe("hasConsistencyFlag", () => {
  const page = (result: string | null): NotionPage => ({
    object: "page",
    id: "d",
    parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
    url: "",
    properties: {
      整合性チェック結果: result === null ? { type: "select", select: null } : { type: "select", select: { name: result } },
    },
  });

  it("関連決定に矛盾候補ありがあれば true", () => {
    expect(hasConsistencyFlag([page("問題なし"), page("矛盾候補あり")])).toBe(true);
  });
  it("無ければ false", () => {
    expect(hasConsistencyFlag([page("問題なし"), page(null)])).toBe(false);
    expect(hasConsistencyFlag([])).toBe(false);
  });
});

describe("buildProjectContext", () => {
  it("設定済みの前提だけを行にする", () => {
    const p: NotionPage = {
      object: "page",
      id: "p",
      parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
      url: "",
      properties: {
        目的: { type: "rich_text", rich_text: [{ plain_text: "利用者管理" }] },
        対象ユーザー: { type: "rich_text", rich_text: [] }, // 未設定
        スコープ: { type: "rich_text", rich_text: [{ plain_text: "検索と表示" }] },
        制約: { type: "rich_text", rich_text: [] },
      },
    };
    expect(buildProjectContext(p)).toBe("目的: 利用者管理\nスコープ: 検索と表示");
  });

  it("ページなしは空文字", () => {
    expect(buildProjectContext(undefined)).toBe("");
  });
});
