import { describe, it, expect } from "vitest";
import { verifyToken, KvIdempotencyStore } from "../src/lib/verify.js";

describe("verifyToken", () => {
  it("一致すれば true", () => {
    expect(verifyToken("abc123", "abc123")).toBe(true);
  });
  it("不一致・未設定は false", () => {
    expect(verifyToken("abc", "abcd")).toBe(false);
    expect(verifyToken("wrong", "right")).toBe(false);
    expect(verifyToken(undefined, "x")).toBe(false);
    expect(verifyToken("x", undefined)).toBe(false);
  });
});

/** 最小の KV フェイク（get/put のみ） */
function fakeKv() {
  const map = new Map<string, string>();
  return {
    async get(key: string) {
      return map.get(key) ?? null;
    },
    async put(key: string, value: string) {
      map.set(key, value);
    },
  } as unknown as KVNamespace;
}

describe("KvIdempotencyStore", () => {
  it("初回は false、同じ event_id の2回目は true", async () => {
    const store = new KvIdempotencyStore(fakeKv());
    expect(await store.seen("evt-1")).toBe(false);
    expect(await store.seen("evt-1")).toBe(true);
  });

  it("異なる event_id は独立", async () => {
    const store = new KvIdempotencyStore(fakeKv());
    expect(await store.seen("evt-1")).toBe(false);
    expect(await store.seen("evt-2")).toBe(false);
  });
});
