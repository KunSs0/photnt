import { describe, expect, it } from "vitest";
import {
  buildExportFileName,
  sanitizeFilenameSegment,
} from "./exportSpecs";

describe("exportSpecs 规格化文件命名", () => {
  it("过滤非法路径字符并生成规范文件名", () => {
    expect(sanitizeFilenameSegment("秋季/卫衣:主图 *2026")).toBe(
      "秋季_卫衣_主图_2026",
    );
    expect(
      buildExportFileName({
        sessionTitle: "秋季卫衣 精修",
        seq: 3,
        specId: "ecom_800",
        format: "webp",
      }),
    ).toBe("秋季卫衣_精修_node3_ecom_800.webp");
  });
});
