import { describe, expect, it } from "vitest";
import {
  compilePromptTemplate,
  estimateBatchMatrix,
} from "./compileTemplate";

describe("compileTemplate 提示词编译与批次矩阵预估", () => {
  it("正确替换素材名（去后缀）、规格、序号并拼接约束", () => {
    const out = compilePromptTemplate(
      "商业棚拍 {{素材名}}，适配 {{规格}}，版本 #{{序号}}",
      {
        assetName: "autumn_hoodie.png",
        specLabel: "电商800",
        seq: 2,
        preserve: "主体版型与光影",
        negative: "水印、多余文字",
      },
    );
    expect(out).toBe(
      "商业棚拍 autumn_hoodie，适配 电商800，版本 #2\n保持不变：主体版型与光影\n避免出现：水印、多余文字",
    );
  });

  it("按 素材×模板×规格 展开任务数并触发阈值与上限保护", () => {
    const est = estimateBatchMatrix({
      assetCount: 20,
      templateCount: 1,
      specCount: 2,
      quality: "medium",
    });
    expect(est.totalUnits).toBe(40);
    expect(est.estCostUsd).toBe(1.6);
    expect(est.exceedsMax).toBe(false);
    expect(est.needsExplicitConfirm).toBe(true);

    const overflow = estimateBatchMatrix({
      assetCount: 60,
      templateCount: 2,
      specCount: 2,
      quality: "medium",
      maxUnits: 100,
    });
    expect(overflow.totalUnits).toBe(240);
    expect(overflow.exceedsMax).toBe(true);
  });
});
