import { describe, it, expect } from "vitest";
import {
  text,
  select,
  multiSelect,
  num,
  dateStart,
  relationIds,
  relationHasMore,
  uniqueId,
  dataSourceId,
} from "../src/lib/notion-props.js";
import type { NotionPage } from "../src/types/notion.js";

// 2026-07-23 に webhook.site で実測した要件DBのペイロード（抜粋・整形）
const requirementPage: NotionPage = {
  object: "page",
  id: "3a6098ba-b2cd-8126-b285-c1e4e167a931",
  parent: {
    type: "data_source_id",
    data_source_id: "17503732-8dea-40d3-aefb-ec99423fb83e",
    database_id: "8947688f-d454-420f-a4fd-2cd3d76b6c71",
  },
  url: "https://app.notion.com/p/3a6098bab2cd8126b285c1e4e167a931",
  properties: {
    タイトル: {
      type: "title",
      title: [{ plain_text: "利用者検索における退会済みユーザーの表示制御" }],
    },
    ID: { type: "unique_id", unique_id: { prefix: "REQ", number: 1 } },
    ステータス: { type: "select", select: { name: "レビュー依頼" } },
    レビュー結果: { type: "select", select: null }, // 未設定
    仮定数: { type: "number", number: null }, // 未設定
    本文: {
      type: "rich_text",
      rich_text: [{ plain_text: "管理画面の利用者検索では、退会済みユーザーを適切に扱う。" }],
    },
    受入条件: {
      type: "rich_text",
      rich_text: [{ plain_text: "・退会済みユーザーがフィルターで表示できること" }],
    },
    要件種別: { type: "select", select: { name: "機能要件" } },
    レビュー実施日時: { type: "date", date: null }, // 未設定
    関連決定事項: {
      type: "relation",
      relation: [
        { id: "3a6098ba-b2cd-81cf-b4a2-ca58825b5dbf" },
        { id: "3a6098ba-b2cd-81fb-9661-c6e88b0df9af" },
      ],
      has_more: false,
    },
    プロジェクト: {
      type: "relation",
      relation: [{ id: "3a5098ba-b2cd-8113-a641-ed6b6690c8ae" }],
      has_more: false,
    },
  },
};

describe("notion-props パーサ", () => {
  it("title / rich_text を文字列として取り出す", () => {
    expect(text(requirementPage, "タイトル")).toContain("退会済みユーザー");
    expect(text(requirementPage, "本文")).toContain("適切に扱う");
  });

  it("select を取り出し、未設定は null を返す", () => {
    expect(select(requirementPage, "ステータス")).toBe("レビュー依頼");
    expect(select(requirementPage, "レビュー結果")).toBeNull(); // 未設定
  });

  it("number の未設定は null を返す", () => {
    expect(num(requirementPage, "仮定数")).toBeNull();
  });

  it("date の未設定（date:null）で落ちず null を返す", () => {
    // date.start を直接掘るとクラッシュするケース。ここが回帰しやすい
    expect(dateStart(requirementPage, "レビュー実施日時")).toBeNull();
  });

  it("relation の ID 配列を取り出す", () => {
    expect(relationIds(requirementPage, "関連決定事項")).toHaveLength(2);
    expect(relationIds(requirementPage, "プロジェクト")).toEqual([
      "3a5098ba-b2cd-8113-a641-ed6b6690c8ae",
    ]);
  });

  it("has_more を判定できる", () => {
    expect(relationHasMore(requirementPage, "関連決定事項")).toBe(false);
  });

  it("unique_id を DEC-2 形式に整形する", () => {
    expect(uniqueId(requirementPage, "ID")).toBe("REQ-1");
  });

  it("data_source_id を取り出す", () => {
    expect(dataSourceId(requirementPage)).toBe(
      "17503732-8dea-40d3-aefb-ec99423fb83e"
    );
  });

  it("properties が空でも落ちない（オートメーション未選択ケース）", () => {
    const empty: NotionPage = { ...requirementPage, properties: {} };
    expect(text(empty, "本文")).toBe("");
    expect(select(empty, "ステータス")).toBeNull();
    expect(relationIds(empty, "プロジェクト")).toEqual([]);
    expect(dateStart(empty, "レビュー実施日時")).toBeNull();
  });
});
