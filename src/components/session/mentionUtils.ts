export interface MentionMatch {
  /** `@` 字符在文本中的起始索引 */
  start: number;
  /** 当前光标位置 */
  end: number;
  /** `@` 后紧跟的检索关键词 */
  query: string;
}

/**
 * 检测光标前是否处于 `@素材检索` 触发上下文：
 * - 允许 `@` 位于句首或空白/标点之后；
 * - 遇到空格或换行即结束本次 `@` 匹配；
 * - 避免误触发邮箱地址（如 `user@example.com` 中 `@` 前为字母/数字）。
 */
export function findActiveMention(
  text: string,
  cursor: number,
): MentionMatch | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  const atIndex = before.lastIndexOf("@");
  if (atIndex < 0) return null;

  if (atIndex > 0) {
    const prevChar = before[atIndex - 1];
    if (/[a-zA-Z0-9._-]/.test(prevChar)) {
      return null;
    }
  }

  const query = before.slice(atIndex + 1);
  if (/\s/.test(query)) return null;

  return {
    start: atIndex,
    end: safeCursor,
    query,
  };
}

/** 将当前 `@query` 替换为 `@assetName ` 并返回新文本与新光标位置 */
export function applyMentionSelection(
  text: string,
  match: MentionMatch,
  assetName: string,
): { nextText: string; nextCursor: number } {
  const inserted = `@${assetName} `;
  const nextText = text.slice(0, match.start) + inserted + text.slice(match.end);
  return {
    nextText,
    nextCursor: match.start + inserted.length,
  };
}

/**
 * 检测光标前是否处于 `/修图Skill` 触发上下文：
 * - 允许 `/` 位于句首或空白之后；
 * - 遇到空格或换行即结束本次 `/` 匹配；
 * - 避免误触发网址（`https://`）或路径（`a/b`）。
 */
export function findActiveSlashSkill(
  text: string,
  cursor: number,
): MentionMatch | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  const slashIndex = before.lastIndexOf("/");
  if (slashIndex < 0) return null;

  if (slashIndex > 0) {
    const prevChar = before[slashIndex - 1];
    if (!/\s/.test(prevChar)) {
      return null;
    }
  }

  const query = before.slice(slashIndex + 1);
  if (/\s/.test(query)) return null;

  return {
    start: slashIndex,
    end: safeCursor,
    query,
  };
}

/** 选中 `/` 修图 Skill 后，移除 `/query` 保持输入框清爽 */
export function removeSlashQuery(
  text: string,
  match: MentionMatch,
): { nextText: string; nextCursor: number } {
  const nextText = text.slice(0, match.start) + text.slice(match.end);
  return {
    nextText,
    nextCursor: match.start,
  };
}
