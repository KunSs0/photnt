import { describe, expect, it } from "vitest";
import { generateNumericCode, verifyNumericCode } from "./captcha";

describe("captcha 客户端 4 位数字验证码", () => {
  it("生成纯 4 位数字字符串", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateNumericCode(4);
      expect(code).toMatch(/^\d{4}$/);
    }
  });

  it("校验精确匹配并忽略前后空格", () => {
    expect(verifyNumericCode("4829", "4829")).toBe(true);
    expect(verifyNumericCode(" 4829 ", "4829")).toBe(true);
    expect(verifyNumericCode("4820", "4829")).toBe(false);
    expect(verifyNumericCode("", "4829")).toBe(false);
  });
});
