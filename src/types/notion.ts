/**
 * Notion データベースオートメーション Webhook のペイロード型。
 * 実測（2026-07-23, webhook.site）で確認した構造に基づく。
 * properties はオートメーション設定で選択したプロパティのみ届く。
 */

export interface AutomationWebhook {
  source: {
    type: "automation";
    automation_id: string;
    action_id: string;
    event_id: string;
    attempt: number;
  };
  data: NotionPage;
}

export interface NotionPage {
  object: "page";
  id: string;
  created_time?: string;
  last_edited_time?: string;
  created_by?: { object: "user"; id: string };
  last_edited_by?: { object: "user"; id: string };
  parent: {
    type: "data_source_id";
    data_source_id: string;
    database_id: string;
  };
  properties: Record<string, NotionProperty>;
  url: string;
}

/**
 * プロパティ共通のフィールド。
 * `id` は relation の has_more 補完取得（GET /pages/{id}/properties/{property_id}）に使う。
 */
export interface PropertyBase {
  /** プロパティ ID。ペイロードに含まれない場合もあるため任意 */
  id?: string;
}

/** よく使うプロパティ型のユニオン（必要に応じて拡張） */
export type NotionProperty =
  | TitleProperty
  | RichTextProperty
  | SelectProperty
  | MultiSelectProperty
  | DateProperty
  | NumberProperty
  | RelationProperty
  | UniqueIdProperty
  | FormulaProperty
  | { type: string; [k: string]: unknown }; // 未知の型のフォールバック

export interface RichTextItem {
  plain_text: string;
  [k: string]: unknown;
}

export interface TitleProperty extends PropertyBase {
  type: "title";
  title: RichTextItem[];
}
export interface RichTextProperty extends PropertyBase {
  type: "rich_text";
  rich_text: RichTextItem[];
}
export interface SelectProperty extends PropertyBase {
  type: "select";
  select: { id?: string; name: string; color?: string } | null;
}
export interface MultiSelectProperty extends PropertyBase {
  type: "multi_select";
  multi_select: Array<{ id?: string; name: string; color?: string }>;
}
export interface DateProperty extends PropertyBase {
  type: "date";
  date: { start: string; end: string | null; time_zone?: string | null } | null;
}
export interface NumberProperty extends PropertyBase {
  type: "number";
  number: number | null;
}
export interface RelationProperty extends PropertyBase {
  type: "relation";
  relation: Array<{ id: string }>;
  has_more: boolean;
}
export interface UniqueIdProperty extends PropertyBase {
  type: "unique_id";
  unique_id: { prefix: string | null; number: number };
}
export interface FormulaProperty extends PropertyBase {
  type: "formula";
  formula: { type: string; [k: string]: unknown };
}
