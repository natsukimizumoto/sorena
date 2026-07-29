#!/usr/bin/env node
/**
 * PostToolUse フック: src/ 配下の TypeScript を編集したら型チェックを走らせ、
 * エラーがあれば Claude にフィードバックする（exit 2）。
 *
 * これにより「型が壊れたまま次の編集に進む」のを防ぐ。
 * テストは重いので毎回は回さない（skill / 明示コマンドで実行）。
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const payload = (() => {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
})();

const input = payload.tool_input ?? {};
const path = input.file_path ?? input.path ?? "";

// TS/TSX の変更時のみ
if (!/\.(ts|tsx)$/.test(path)) process.exit(0);

try {
  execSync("npm run typecheck", { stdio: "pipe", encoding: "utf8" });
  process.exit(0);
} catch (e) {
  const out = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.trim();
  process.stderr.write(
    `[run-typecheck] 型エラーが残っています。修正してから次に進んでください:\n${out}\n`
  );
  process.exit(2);
}
