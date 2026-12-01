import { describe, expect, it } from "vitest";
import {
  applyMentionSelection,
  findActiveMention,
  findActiveSlashSkill,
  removeSlashQuery,
} from "./mentionUtils";

describe("mentionUtils 提示词 @ 素材库检索", () => {
  it("支持句首与句中触发 @ 关键词检索并忽略邮箱中的 @", () => {
    expect(findActiveMention("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(findActiveMention("把 @卫衣", 5)).toEqual({
      start: 2,
      end: 5,
      query: "卫衣",
    });
    expect(findActiveMention("把 @卫衣 换成蓝色", 10)).toBeNull();
    expect(findActiveMention("联系 user@example", 15)).toBeNull();
  });

  it("选中素材后准确替换 @query 并把光标移动到后缀空格之后", () => {
    const text = "把 @卫 改成深灰背景";
    const match = findActiveMention(text, 4)!;
    const res = applyMentionSelection(text, match, "hoodie.png");
    expect(res.nextText).toBe("把 @hoodie.png  改成深灰背景");
    expect(res.nextCursor).toBe(14);
  });

  it("识别句首或空白后的 / 修图技能呼出，并忽略 URL 或比例斜杠", () => {
    expect(findActiveSlashSkill("/", 1)).toEqual({
      start: 0,
      end: 1,
      query: "",
    });
    expect(findActiveSlashSkill("轻轻提亮 /人像", 8)).toEqual({
      start: 5,
      end: 8,
      query: "人像",
    });
    expect(findActiveSlashSkill("https://example.com/a", 21)).toBeNull();
    expect(findActiveSlashSkill("16/9 比例", 4)).toBeNull();

    const m = findActiveSlashSkill("轻轻提亮 /人像", 8)!;
    const { nextText, nextCursor } = removeSlashQuery("轻轻提亮 /人像", m);
    expect(nextText).toBe("轻轻提亮 ");
    expect(nextCursor).toBe(5);
  });
});
