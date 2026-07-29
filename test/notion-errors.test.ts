import { describe, it, expect, vi, afterEach } from "vitest";
import { writeConsistencyResult } from "../src/lib/notion.js";

// 12文字未満にして guard-secrets の誤検知を避けつつ、識別可能な値
const FAKE_TOKEN = "sekret-abc";

afterEach(() => vi.unstubAllGlobals());

describe("Notion 書き込みエラーの秘密漏洩防止", () => {
  it("エラー本文にトークンを含めない（Authorization には載るが漏れない）", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ code: "internal_server_error", message: "boom" }), {
          status: 500,
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    let caught: unknown;
    try {
      await writeConsistencyResult(FAKE_TOKEN, "page-1", { result: "問題なし", memo: "" });
    } catch (e) {
      caught = e;
    }

    // リトライ上限後にエラーが投げられる
    expect(caught).toBeInstanceOf(Error);
    const msg = (caught as Error).message;
    // 状態と Notion 側の code/message は出す
    expect(msg).toContain("500");
    expect(msg).toContain("internal_server_error");
    // トークンは絶対に出さない
    expect(msg).not.toContain(FAKE_TOKEN);

    // トークンは Authorization ヘッダには載っている（＝使われているが、エラーには漏れない）
    const firstCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = firstCall[1].headers as Record<string, string>;
    expect(headers.Authorization).toContain(FAKE_TOKEN);
  });
});
