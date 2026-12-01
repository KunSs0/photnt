import { beforeEach, describe, expect, it } from "vitest";
import { useSessionStore } from "./sessionStore";

describe("sessionStore 会话单活与二次创作流转", () => {
  beforeEach(async () => {
    useSessionStore.setState({
      sessions: [],
      activeSessionId: null,
      nodes: [],
      progressByNodeId: {},
      highlightedNodeId: null,
      loading: false,
    });
    await useSessionStore.getState().bootstrap();
  });

  it("提交任务后节点追加到底部并锁定会话，直至停止或完成才解锁", async () => {
    const store = useSessionStore.getState();
    store.setPrompt("把卫衣换成深炭灰色，保留自然褶皱");

    const n1 = await useSessionStore.getState().submitCurrentDraft();
    expect(n1).not.toBeNull();
    expect(n1?.seq).toBe(1);
    expect(n1?.status).toBe("running");

    // 会话单活锁：运行中不可再次提交
    useSessionStore.getState().setPrompt("第二条不应被允许");
    await expect(
      useSessionStore.getState().submitCurrentDraft(),
    ).rejects.toThrow("当前会话有正在执行的任务");

    // 手动停止后解锁
    await useSessionStore.getState().stopActiveNode();
    expect(useSessionStore.getState().getActiveRunningNode()).toBeNull();
    expect(useSessionStore.getState().nodes[0].status).toBe("canceled");
  });

  it("支持基于已完成节点发起二次创作并记录父节点血缘", async () => {
    const store = useSessionStore.getState();
    store.setPrompt("极简暗黑商业产品摄影");
    const n1 = await useSessionStore.getState().submitCurrentDraft();
    expect(n1).not.toBeNull();

    // 模拟后端发出完成事件（固定单张产出）
    useSessionStore.getState().handleDone({
      sessionId: n1!.sessionId,
      node: {
        ...n1!,
        status: "succeeded",
        finishedAt: Date.now(),
        output: {
          versionId: "v-1",
          path: "versions/v-1.png",
          width: 1024,
          height: 1024,
          latencyMs: 3200,
          costUsd: 0.04,
          accepted: false,
          createdAt: Date.now(),
        },
      },
    });

    const completedNode = useSessionStore.getState().nodes[0];
    useSessionStore.getState().startRemixFromNode(completedNode);
    expect(useSessionStore.getState().composer.remixFromNode?.id).toBe(
      completedNode.id,
    );

    useSessionStore.getState().setPrompt("把背景替换成哑光水泥墙");
    const n2 = await useSessionStore.getState().submitCurrentDraft();
    expect(n2?.seq).toBe(2);
    expect(n2?.parentNodeId).toBe(completedNode.id);
    expect(n2?.parentSeq).toBe(1);
    // 新节点追加在底部，且会话标题自动更新为最后一次提示词
    expect(useSessionStore.getState().nodes.map((n) => n.seq)).toEqual([1, 2]);
    expect(useSessionStore.getState().sessions[0].title).toBe(
      "把背景替换成哑光水泥墙",
    );
  });

  it("支持携带蒙版提交与失败/停止节点一键重试", async () => {
    const store = useSessionStore.getState();
    store.setPrompt("只把袖口改为白色");
    const n1 = await useSessionStore.getState().submitCurrentDraft([137, 80, 78, 71]);
    expect(n1?.hasMask).toBe(true);

    // 模拟失败后解锁并重试
    useSessionStore.getState().handleError({
      sessionId: n1!.sessionId,
      nodeId: n1!.id,
      code: "RATE_LIMIT",
      message: "触发限流",
      retryable: true,
    });
    expect(useSessionStore.getState().nodes[0].status).toBe("failed");
    expect(useSessionStore.getState().getActiveRunningNode()).toBeNull();

    const retried = await useSessionStore.getState().retryNode(n1!.id);
    expect(retried?.id).toBe(n1!.id);
    expect(retried?.seq).toBe(1);
    expect(retried?.status).toBe("running");
    expect(retried?.prompt).toBe("只把袖口改为白色");
    expect(useSessionStore.getState().nodes).toHaveLength(1);
  });
});
