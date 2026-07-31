/**
 * LLM リクエストのパラメータ回帰テスト。
 * claude-opus-5 は thinking がデフォルト ON で、max_tokens は「思考 + 応答」の合計上限。
 * effort と max_tokens が抜けると、思考で上限を使い切って JSON が切れ、監査が空振りする。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const createMock = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: createMock };
  },
}));

const { auditJson, AuditFailure } = await import("../src/lib/anthropic.js");

/** JSON テキストを 1 ブロック返す応答 */
function textResponse(json: string) {
  return { content: [{ type: "text", text: json }] };
}

beforeEach(() => {
  createMock.mockReset();
});

describe("auditJson のリクエストパラメータ", () => {
  it("モデル・effort・max_tokens を指定して呼ぶ", async () => {
    createMock.mockResolvedValue(textResponse('{"result":"問題なし"}'));

    await auditJson("key", "SYS", "USER");

    expect(createMock).toHaveBeenCalledTimes(1);
    const params = createMock.mock.calls[0]![0] as Record<string, any>;
    expect(params.model).toBe("claude-opus-5");
    // 思考は残す（監査は多段推論が要る）が high は過剰なので medium
    expect(params.output_config).toEqual({ effort: "medium" });
    // 思考 + 応答の合計上限。指摘一覧の想定長より広いこと
    expect(params.max_tokens).toBeGreaterThanOrEqual(24000);
    expect(params.system).toBe("SYS");
    expect(params.messages).toEqual([{ role: "user", content: "USER" }]);
  });

  it("effort と model は監査ごとに上書きできる", async () => {
    createMock.mockResolvedValue(textResponse("{}"));

    // 要件レビューは出力量が多く、medium だと waitUntil 上限内に完了しない（2026-07-31 実測）
    await auditJson("key", "SYS", "USER", { effort: "low", model: "claude-sonnet-5" });

    const params = createMock.mock.calls[0]![0] as Record<string, any>;
    expect(params.output_config).toEqual({ effort: "low" });
    expect(params.model).toBe("claude-sonnet-5");
  });

  it("maxTokens の明示指定は尊重する", async () => {
    createMock.mockResolvedValue(textResponse("{}"));

    await auditJson("key", "SYS", "USER", { maxTokens: 32000 });

    expect((createMock.mock.calls[0]![0] as Record<string, any>).max_tokens).toBe(32000);
  });

  it("JSON パース失敗はリトライし、上限で AuditFailure を投げる", async () => {
    createMock.mockResolvedValue(textResponse("これは JSON ではありません"));

    await expect(auditJson("key", "SYS", "USER", { attempts: 2 })).rejects.toBeInstanceOf(
      AuditFailure
    );
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it("API エラーもリトライ対象（次の試行で成功すれば結果を返す）", async () => {
    createMock
      .mockRejectedValueOnce(new Error("529 overloaded"))
      .mockResolvedValueOnce(textResponse('{"result":"矛盾候補あり"}'));

    await expect(auditJson("key", "SYS", "USER")).resolves.toEqual({ result: "矛盾候補あり" });
    expect(createMock).toHaveBeenCalledTimes(2);
  });
});
