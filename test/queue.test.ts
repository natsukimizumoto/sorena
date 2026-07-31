/**
 * ジョブキューと scheduled ディスパッチャの回帰テスト。
 * 監査が「黙って実行されない」状態を作らないことが要点。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/handlers/consistency-check.js", () => ({
  handleConsistencyCheck: vi.fn(async () => {}),
}));
vi.mock("../src/handlers/requirement-review.js", () => ({
  handleRequirementReview: vi.fn(async () => {}),
}));

const { enqueue, claim, requeue, pendingCount, MAX_ATTEMPTS } = await import("../src/lib/queue.js");
const { handleScheduled } = await import("../src/handlers/scheduled.js");
const { handleConsistencyCheck } = await import("../src/handlers/consistency-check.js");
const { handleRequirementReview } = await import("../src/handlers/requirement-review.js");
const { fakeKv } = await import("./helpers/fake-kv.js");

function payload(pageId: string, eventId: string): any {
  return {
    source: { type: "automation", automation_id: "a", action_id: "b", event_id: eventId, attempt: 1 },
    data: {
      object: "page",
      id: pageId,
      parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
      properties: {},
      url: "",
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("ジョブキュー", () => {
  it("積んだジョブを取り出せる", async () => {
    const kv = fakeKv() as any;
    await enqueue(kv, "review", payload("p1", "e1"));

    const jobs = await claim(kv, 10);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.kind).toBe("review");
    expect(jobs[0]!.body.data.id).toBe("p1");
    expect(jobs[0]!.attempts).toBe(0);
  });

  it("取り出したジョブは KV から消える（二重処理を減らす）", async () => {
    const kv = fakeKv() as any;
    await enqueue(kv, "consistency", payload("p1", "e1"));

    await claim(kv, 10);
    expect(await pendingCount(kv)).toBe(0);
  });

  it("投入順に取り出す", async () => {
    const kv = fakeKv() as any;
    await enqueue(kv, "consistency", payload("first", "e1"));
    await new Promise((r) => setTimeout(r, 2));
    await enqueue(kv, "review", payload("second", "e2"));

    const jobs = await claim(kv, 10);
    expect(jobs.map((j) => j.body.data.id)).toEqual(["first", "second"]);
  });

  it("limit を超えて取り出さない（残りは次の tick に回す）", async () => {
    const kv = fakeKv() as any;
    for (let i = 0; i < 5; i++) await enqueue(kv, "review", payload(`p${i}`, `e${i}`));

    expect(await claim(kv, 2)).toHaveLength(2);
    expect(await pendingCount(kv)).toBe(3);
  });

  it("壊れた値は破棄して読み飛ばす（キューを詰まらせない）", async () => {
    const kv = fakeKv() as any;
    await kv.put("job:000000000000001:broken", "{ これは JSON ではない");
    await enqueue(kv, "review", payload("ok", "e1"));

    const jobs = await claim(kv, 10);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.body.data.id).toBe("ok");
    expect(await pendingCount(kv)).toBe(0);
  });

  it("失敗したジョブは attempts を増やして積み直す", async () => {
    const kv = fakeKv() as any;
    await enqueue(kv, "review", payload("p1", "e1"));
    const [job] = await claim(kv, 1);

    expect(await requeue(kv, job!)).toBe(true);
    const [again] = await claim(kv, 1);
    expect(again!.attempts).toBe(1);
  });

  it("上限に達したら積み直さず破棄する", async () => {
    const kv = fakeKv() as any;
    await enqueue(kv, "review", payload("p1", "e1"), MAX_ATTEMPTS - 1);
    const [job] = await claim(kv, 1);

    expect(await requeue(kv, job!)).toBe(false);
    expect(await pendingCount(kv)).toBe(0);
  });
});

describe("scheduled ディスパッチャ", () => {
  const env = () => ({ NOTION_TOKEN: "n", WEBHOOK_TOKEN: "w", ANTHROPIC_API_KEY: "a" }) as any;

  it("kind に応じて対応するハンドラを呼ぶ", async () => {
    const e = { ...env(), IDEMPOTENCY: fakeKv() };
    await enqueue(e.IDEMPOTENCY, "consistency", payload("p1", "e1"));
    await new Promise((r) => setTimeout(r, 2));
    await enqueue(e.IDEMPOTENCY, "review", payload("p2", "e2"));

    await handleScheduled(e);

    expect(handleConsistencyCheck).toHaveBeenCalledTimes(1);
    expect(handleRequirementReview).toHaveBeenCalledTimes(1);
    expect(await pendingCount(e.IDEMPOTENCY)).toBe(0);
  });

  it("ジョブが無ければ何もしない", async () => {
    const e = { ...env(), IDEMPOTENCY: fakeKv() };
    await handleScheduled(e);
    expect(handleConsistencyCheck).not.toHaveBeenCalled();
  });

  it("1 件が例外を投げても残りを処理し、失敗分は積み直す", async () => {
    const e = { ...env(), IDEMPOTENCY: fakeKv() };
    (handleConsistencyCheck as any).mockRejectedValueOnce(new Error("boom"));
    await enqueue(e.IDEMPOTENCY, "consistency", payload("ng", "e1"));
    await new Promise((r) => setTimeout(r, 2));
    await enqueue(e.IDEMPOTENCY, "review", payload("ok", "e2"));

    await handleScheduled(e);

    expect(handleRequirementReview).toHaveBeenCalledTimes(1); // 後続は止まらない
    const remaining = await claim(e.IDEMPOTENCY, 10);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.body.data.id).toBe("ng");
    expect(remaining[0]!.attempts).toBe(1);
  });

  it("KV 未設定なら何もせず落ちない", async () => {
    await expect(handleScheduled(env())).resolves.toBeUndefined();
  });
});
