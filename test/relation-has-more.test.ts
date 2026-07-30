/**
 * relation の has_more 補完取得の回帰テスト。
 * 25 件で打ち切られた関連決定事項を取りこぼすと、矛盾候補の見落とし（＝誤って問題なし）に直結する。
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  fetchRelationIds,
  resolveRelationIds,
  IncompleteRelationError,
} from "../src/lib/notion.js";
import { propertyId } from "../src/lib/notion-props.js";
import type { NotionPage } from "../src/types/notion.js";

function pageWith(relation: Record<string, unknown>): NotionPage {
  return {
    object: "page",
    id: "page-1",
    parent: {
      type: "data_source_id",
      data_source_id: "ds-1",
      database_id: "db-1",
    },
    url: "https://app.notion.com/p/page-1",
    properties: { 関連決定事項: relation as never },
  };
}

function propertyItems(ids: string[], nextCursor: string | null) {
  return {
    ok: true,
    json: async () => ({
      object: "list",
      results: ids.map((id) => ({ object: "property_item", type: "relation", relation: { id } })),
      has_more: nextCursor !== null,
      next_cursor: nextCursor,
    }),
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("propertyId", () => {
  it("ペイロードのプロパティ ID を取り出す", () => {
    const page = pageWith({ id: "Tz8_bQ", type: "relation", relation: [], has_more: true });
    expect(propertyId(page, "関連決定事項")).toBe("Tz8_bQ");
  });

  it("ID が無ければ null（補完取得できない）", () => {
    const page = pageWith({ type: "relation", relation: [], has_more: true });
    expect(propertyId(page, "関連決定事項")).toBeNull();
  });
});

describe("fetchRelationIds", () => {
  it("ページングを最後まで辿って全件返す", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(propertyItems(["a", "b"], "cursor-2"))
      .mockResolvedValueOnce(propertyItems(["c"], null));
    vi.stubGlobal("fetch", fetchMock);

    const ids = await fetchRelationIds("tok", "page-1", "Tz8_bQ");

    expect(ids).toEqual(["a", "b", "c"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondUrl = String(fetchMock.mock.calls[1]![0]);
    expect(secondUrl).toContain("/pages/page-1/properties/Tz8_bQ");
    expect(secondUrl).toContain("start_cursor=cursor-2");
  });

  it("プロパティ ID を再エンコードしない（ペイロード上で既にエンコード済み）", async () => {
    const fetchMock = vi.fn().mockResolvedValue(propertyItems([], null));
    vi.stubGlobal("fetch", fetchMock);

    // 2026-07-30 実測の要件DB「関連決定事項」の property id
    await fetchRelationIds("tok", "page-1", "O%3F%3Fm");

    const url = String(fetchMock.mock.calls[0]![0]);
    expect(url).toContain("/properties/O%3F%3Fm");
    // 二重エンコードしていないこと（%25 になったら 404 になる）
    expect(url).not.toContain("%253F");
  });
});

describe("resolveRelationIds", () => {
  it("has_more:false なら API を叩かずペイロードの値を返す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const page = pageWith({
      id: "Tz8_bQ",
      type: "relation",
      relation: [{ id: "a" }, { id: "b" }],
      has_more: false,
    });

    await expect(resolveRelationIds("tok", page, "関連決定事項")).resolves.toEqual(["a", "b"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("has_more:true なら補完取得した全件を返す（打ち切り分を含む）", async () => {
    const fetchMock = vi.fn().mockResolvedValue(propertyItems(["a", "b", "c"], null));
    vi.stubGlobal("fetch", fetchMock);
    const page = pageWith({
      id: "Tz8_bQ",
      type: "relation",
      relation: [{ id: "a" }], // 打ち切られた状態
      has_more: true,
    });

    await expect(resolveRelationIds("tok", page, "関連決定事項")).resolves.toEqual(["a", "b", "c"]);
  });

  it("has_more:true かつ property id 無しは例外（不完全な入力で監査しない）", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const page = pageWith({ type: "relation", relation: [{ id: "a" }], has_more: true });

    await expect(resolveRelationIds("tok", page, "関連決定事項")).rejects.toBeInstanceOf(
      IncompleteRelationError
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("プロパティ自体が無ければ空配列（オートメーション未選択ケース）", async () => {
    const page: NotionPage = { ...pageWith({}), properties: {} };
    await expect(resolveRelationIds("tok", page, "関連決定事項")).resolves.toEqual([]);
  });
});
