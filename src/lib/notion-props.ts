/**
 * Notion プロパティの安全な取り出しユーティリティ。
 * 生ペイロードを各所で直接掘らず、必ずこの層を通す（CLAUDE.md 3）。
 *
 * 実測で判明した「未設定時の表現」に対応:
 *   select      未設定 → select: null
 *   date        未設定 → date: null（date.start を直接掘るとクラッシュ）
 *   rich_text   空     → []
 *   relation    has_more:true のとき取りこぼしあり → 呼び出し側で補完取得
 */
import type { NotionPage, NotionProperty } from "../types/notion.js";

function get(page: NotionPage, key: string): NotionProperty | undefined {
  return page.properties[key];
}

/** title / rich_text → 連結した文字列（未設定は ""） */
export function text(page: NotionPage, key: string): string {
  const p = get(page, key);
  if (!p) return "";
  if (p.type === "title" && Array.isArray((p as any).title)) {
    return (p as any).title.map((t: any) => t.plain_text ?? "").join("");
  }
  if (p.type === "rich_text" && Array.isArray((p as any).rich_text)) {
    return (p as any).rich_text.map((t: any) => t.plain_text ?? "").join("");
  }
  return "";
}

/** select → 選択肢名（未設定は null） */
export function select(page: NotionPage, key: string): string | null {
  const p = get(page, key);
  if (!p || p.type !== "select") return null;
  const v = (p as any).select;
  return v ? v.name : null;
}

/** multi_select → 選択肢名の配列（未設定は []） */
export function multiSelect(page: NotionPage, key: string): string[] {
  const p = get(page, key);
  if (!p || p.type !== "multi_select") return [];
  const arr = (p as any).multi_select;
  return Array.isArray(arr) ? arr.map((v: any) => v.name) : [];
}

/** number → 数値（未設定は null） */
export function num(page: NotionPage, key: string): number | null {
  const p = get(page, key);
  if (!p || p.type !== "number") return null;
  const v = (p as any).number;
  return typeof v === "number" ? v : null;
}

/** date の開始日時（未設定は null。date 自体が null のケースを吸収） */
export function dateStart(page: NotionPage, key: string): string | null {
  const p = get(page, key);
  if (!p || p.type !== "date") return null;
  const d = (p as any).date;
  return d && typeof d.start === "string" ? d.start : null;
}

/** relation の ID 配列（未設定は []）。取りこぼしがあれば hasMore で判定 */
export function relationIds(page: NotionPage, key: string): string[] {
  const p = get(page, key);
  if (!p || p.type !== "relation") return [];
  const arr = (p as any).relation;
  return Array.isArray(arr) ? arr.map((r: any) => r.id) : [];
}

/** relation が has_more:true か（true なら Notion API で補完取得が必要） */
export function relationHasMore(page: NotionPage, key: string): boolean {
  const p = get(page, key);
  if (!p || p.type !== "relation") return false;
  return (p as any).has_more === true;
}

/**
 * プロパティ ID（未取得なら null）。
 * relation が has_more:true のとき、GET /pages/{id}/properties/{property_id} での
 * 補完取得に使う。プロパティ名では引けないため ID が必要。
 */
export function propertyId(page: NotionPage, key: string): string | null {
  const p = get(page, key);
  return p && typeof p.id === "string" ? p.id : null;
}

/** unique_id → "DEC-2" 形式（prefix が無ければ番号のみ） */
export function uniqueId(page: NotionPage, key: string): string | null {
  const p = get(page, key);
  if (!p || p.type !== "unique_id") return null;
  const u = (p as any).unique_id;
  if (!u || typeof u.number !== "number") return null;
  return u.prefix ? `${u.prefix}-${u.number}` : String(u.number);
}

/** どの DB のレコードか（data_source_id） */
export function dataSourceId(page: NotionPage): string {
  return page.parent?.data_source_id ?? "";
}
