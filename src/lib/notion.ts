/**
 * Notion API クライアント（読み書き）。
 * ハンドラから直接 fetch せず、必ずこの層を通す（CLAUDE.md 4）。
 *
 * 方針:
 *   - 安定版 API（Notion-Version 2022-06-28）を使う
 *   - 読み: POST /databases/{id}/query（リレーション＋ステータスで絞り、ページング対応）
 *           GET  /pages/{id}（リレーション先の取得）
 *   - 書き: PATCH /pages/{id}（監査結果のプロパティのみ。本文・受入条件は触らない）
 *   - 書き込みは指数バックオフで最大 3 回リトライ（notion-write スキル）
 *   - トークンをログ・エラーに出さない（CLAUDE.md 2-4）
 */
import type { NotionPage } from "../types/notion.js";

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";
const RICH_TEXT_LIMIT = 2000;

// ---- 書き戻しの入力型 --------------------------------------------------------

/** 決定事項DB（整合性監査の結果）に書く値 */
export interface ConsistencyWrite {
  result: "問題なし" | "矛盾候補あり";
  /** 「DEC-XX（型・確信度）：説明」形式で列挙済みの文字列 */
  memo: string;
}

/** 要件DB（要件レビューの結果）に書く値 */
export interface ReviewWrite {
  reviewResult: "問題なし" | "曖昧" | "条件不足" | "前提不足" | "要確認" | "実装不能";
  /** 総括（レビューコメント） */
  comment: string;
  /** 整形済みの指摘一覧（レビュー指摘一覧） */
  findings: string;
  /** 「暗黙の前提」の検出件数 */
  assumptionCount: number;
  /** 要件×決定の整合性結果（任意） */
  consistencyResult?: "問題なし" | "要確認";
  /** 監査実行日時（ISO 8601）。省略時は now */
  reviewedAt?: string;
  /**
   * true のときだけ ステータス を「レビュー済み」に更新する。
   * 監査失敗時は false（レビュー依頼のまま残す）。既定は false。
   */
  markReviewed?: boolean;
}

// ---- 純粋関数（ネットワーク不要・テスト対象） ------------------------------

/** rich_text を 2000 文字上限で分割した配列に整形する */
export function splitRichText(text: string): Array<{ text: { content: string } }> {
  if (!text) return [{ text: { content: "" } }];
  const chunks: Array<{ text: { content: string } }> = [];
  for (let i = 0; i < text.length; i += RICH_TEXT_LIMIT) {
    chunks.push({ text: { content: text.slice(i, i + RICH_TEXT_LIMIT) } });
  }
  return chunks;
}

/** 決定事項DB への書き込みプロパティを構築する（本文等は含めない） */
export function buildConsistencyProperties(v: ConsistencyWrite): Record<string, unknown> {
  return {
    整合性チェック結果: { select: { name: v.result } },
    矛盾メモ: { rich_text: splitRichText(v.memo) },
  };
}

/**
 * 要件DB への書き込みプロパティを構築する。
 * 本文・受入条件・リレーションは絶対に含めない（監査結果のみ）。
 */
export function buildReviewProperties(v: ReviewWrite): Record<string, unknown> {
  const props: Record<string, unknown> = {
    レビュー結果: { select: { name: v.reviewResult } },
    レビューコメント: { rich_text: splitRichText(v.comment) },
    レビュー指摘一覧: { rich_text: splitRichText(v.findings) },
    仮定数: { number: v.assumptionCount },
    レビュー実施日時: { date: { start: v.reviewedAt ?? new Date().toISOString() } },
  };
  if (v.consistencyResult) {
    props.整合性チェック結果 = { select: { name: v.consistencyResult } };
  }
  // 成功時のみステータスを進める。失敗時（markReviewed 省略/false）はレビュー依頼のまま。
  if (v.markReviewed) {
    props.ステータス = { select: { name: "レビュー済み" } };
  }
  return props;
}

// ---- I/O ヘルパ --------------------------------------------------------------

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Notion-Version": NOTION_VERSION,
    "Content-Type": "application/json",
  };
}

/** Notion のエラーは code/message のみ露出（トークンは出さない） */
async function toError(res: Response): Promise<Error> {
  let detail = "";
  try {
    const body = (await res.json()) as { code?: string; message?: string };
    detail = `${body.code ?? ""} ${body.message ?? ""}`.trim();
  } catch {
    detail = res.statusText;
  }
  return new Error(`Notion API ${res.status}: ${detail}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 指数バックオフ付きリトライ（書き込みや一時エラー向け）。5xx/429/ネットワークで再試行 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await sleep(2 ** i * 300);
    }
  }
  throw lastErr;
}

// ---- 読み取り ---------------------------------------------------------------

interface QueryResponse {
  results: NotionPage[];
  has_more: boolean;
  next_cursor: string | null;
}

/**
 * 同一プロジェクトの決定事項を確定的に全件取得する。
 * ステータス ∈ {確定, 変更検討中}（廃止は比較対象外）。ページングを最後まで辿る。
 * 決定レベル「方針」の全件確保やスコープ絞り込みは呼び出し側（監査ロジック）で行う。
 */
export async function fetchProjectDecisions(
  token: string,
  decisionsDatabaseId: string,
  projectPageId: string
): Promise<NotionPage[]> {
  const filter = {
    and: [
      { property: "プロジェクト", relation: { contains: projectPageId } },
      {
        or: [
          { property: "ステータス", select: { equals: "確定" } },
          { property: "ステータス", select: { equals: "変更検討中" } },
        ],
      },
    ],
  };

  const all: NotionPage[] = [];
  let cursor: string | null = null;
  do {
    const res = await withRetry(() =>
      fetch(`${NOTION_API}/databases/${decisionsDatabaseId}/query`, {
        method: "POST",
        headers: headers(token),
        body: JSON.stringify({ filter, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      })
    );
    if (!res.ok) throw await toError(res);
    const data = (await res.json()) as QueryResponse;
    all.push(...data.results);
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);

  return all;
}

/**
 * ページ ID の配列からページを取得する（未決事項・関連決定事項・プロジェクト前提など）。
 * relation の has_more 補完取得や、リレーション先の参照に使う。
 */
export async function fetchPages(token: string, pageIds: string[]): Promise<NotionPage[]> {
  return Promise.all(
    pageIds.map(async (id) => {
      const res = await withRetry(() =>
        fetch(`${NOTION_API}/pages/${id}`, { headers: headers(token) })
      );
      if (!res.ok) throw await toError(res);
      return (await res.json()) as NotionPage;
    })
  );
}

// ---- 書き込み ---------------------------------------------------------------

/** ページのプロパティを更新する（PATCH /pages/{id}）。指数バックオフでリトライ */
async function updatePage(
  token: string,
  pageId: string,
  properties: Record<string, unknown>
): Promise<void> {
  await withRetry(async () => {
    const res = await fetch(`${NOTION_API}/pages/${pageId}`, {
      method: "PATCH",
      headers: headers(token),
      body: JSON.stringify({ properties }),
    });
    if (!res.ok) throw await toError(res);
  });
}

/** 決定事項DB に整合性監査の結果を書き戻す（整合性チェック結果・矛盾メモのみ） */
export async function writeConsistencyResult(
  token: string,
  pageId: string,
  v: ConsistencyWrite
): Promise<void> {
  await updatePage(token, pageId, buildConsistencyProperties(v));
}

/**
 * 要件DB に要件レビューの結果を書き戻す。
 * 本文・受入条件には触れない。ステータスは markReviewed が true のときだけ進める。
 */
export async function writeReviewResult(
  token: string,
  pageId: string,
  v: ReviewWrite
): Promise<void> {
  await updatePage(token, pageId, buildReviewProperties(v));
}
