import { create } from "zustand";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import type {
  Asset,
  JobDoneEvent,
  JobErrorEvent,
  JobProgressEvent,
  NodeParams,
  Session,
  TaskNode,
} from "@/types/domain";

export const DEFAULT_NODE_PARAMS: NodeParams = {
  size: "auto",
  quality: "medium",
  outputFormat: "png",
  pasteBack: true,
  featherPx: 12,
  skillId: null,
};

export interface ComposerDraft {
  remixFromNode: TaskNode | null;
  inputAssets: Asset[];
  prompt: string;
  params: NodeParams;
}

interface ProgressState {
  stage: string;
  percent: number;
}

interface SessionState {
  sessions: Session[];
  activeSessionId: string | null;
  nodes: TaskNode[];
  progressByNodeId: Record<string, ProgressState>;
  highlightedNodeId: string | null;
  loading: boolean;
  importingAssets: boolean;
  importingCount: number;
  composer: ComposerDraft;

  // Derived helper: current session has an active (queued/running) node -> locks composer
  getActiveRunningNode: () => TaskNode | null;

  // Actions
  bootstrap: () => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  createSession: (title?: string) => Promise<Session>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;

  // Composer actions
  setPrompt: (prompt: string) => void;
  updateParams: (patch: Partial<NodeParams>) => void;
  addInputAssets: (assets: Asset[]) => void;
  removeInputAsset: (assetId: string) => void;
  startRemixFromNode: (node: TaskNode) => void;
  clearRemixSource: () => void;
  pickAndAttachImages: () => Promise<void>;
  attachDroppedPaths: (paths: string[]) => Promise<void>;

  // Node lifecycle
  submitCurrentDraft: (maskPng?: number[] | null) => Promise<TaskNode | null>;
  retryNode: (nodeId: string) => Promise<TaskNode | null>;
  stopActiveNode: () => Promise<void>;
  highlightNode: (nodeId: string) => void;

  // Tauri event handlers
  handleProgress: (ev: JobProgressEvent) => void;
  handleDone: (ev: JobDoneEvent) => void;
  handleError: (ev: JobErrorEvent) => void;
}

const MAX_SESSION_TITLE_CHARS = 32;

export function deriveSessionTitle(prompt: string): string {
  const normalized = prompt.trim().replace(/\s+/g, " ");
  if (!normalized) return "未命名会话";
  const chars = Array.from(normalized);
  if (chars.length > MAX_SESSION_TITLE_CHARS) {
    return `${chars.slice(0, MAX_SESSION_TITLE_CHARS).join("")}…`;
  }
  return normalized;
}

const initialComposer = (): ComposerDraft => ({
  remixFromNode: null,
  inputAssets: [],
  prompt: "",
  params: { ...DEFAULT_NODE_PARAMS },
});

export const useSessionStore = create<SessionState>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  nodes: [],
  progressByNodeId: {},
  highlightedNodeId: null,
  loading: false,
  importingAssets: false,
  importingCount: 0,
  composer: initialComposer(),

  getActiveRunningNode() {
    const { nodes } = get();
    return (
      nodes.find((n) => n.status === "running" || n.status === "queued") ?? null
    );
  },

  async bootstrap() {
    set({ loading: true });
    try {
      if (!isTauriRuntime()) {
        const mockSession: Session = {
          id: "preview-session-1",
          title: "默认会话（浏览器预览）",
          archived: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          nodeCount: 0,
          totalCostUsd: 0,
        };
        set({
          sessions: [mockSession],
          activeSessionId: mockSession.id,
          nodes: [],
          loading: false,
        });
        return;
      }

      let sessions = await tauriService.listSessions();
      if (sessions.length === 0) {
        const created = await tauriService.createSession("新会话");
        sessions = [created];
      }
      const activeId = sessions[0].id;
      const nodes = await tauriService.getSessionNodes(activeId);
      set({
        sessions,
        activeSessionId: activeId,
        nodes,
        loading: false,
      });
    } catch {
      set({ loading: false });
    }
  },

  async selectSession(sessionId) {
    if (get().activeSessionId === sessionId) return;
    set({
      activeSessionId: sessionId,
      composer: initialComposer(),
      highlightedNodeId: null,
    });
    if (!isTauriRuntime()) {
      set({ nodes: [] });
      return;
    }
    const nodes = await tauriService.getSessionNodes(sessionId);
    set({ nodes });
  },

  async createSession(title) {
    if (!isTauriRuntime()) {
      const created: Session = {
        id: `preview-${Date.now()}`,
        title: title?.trim() || `会话 ${get().sessions.length + 1}`,
        archived: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nodeCount: 0,
        totalCostUsd: 0,
      };
      set((s) => ({
        sessions: [created, ...s.sessions],
        activeSessionId: created.id,
        nodes: [],
        composer: initialComposer(),
      }));
      return created;
    }
    const created = await tauriService.createSession(title);
    set((s) => ({
      sessions: [created, ...s.sessions],
      activeSessionId: created.id,
      nodes: [],
      composer: initialComposer(),
    }));
    return created;
  },

  async renameSession(sessionId, title) {
    const trimmed = title.trim();
    if (!trimmed) return;
    if (isTauriRuntime()) {
      await tauriService.renameSession(sessionId, trimmed);
    }
    set((s) => ({
      sessions: s.sessions.map((item) =>
        item.id === sessionId ? { ...item, title: trimmed } : item,
      ),
    }));
  },

  async deleteSession(sessionId) {
    if (isTauriRuntime()) {
      await tauriService.deleteSession(sessionId);
    }
    const remaining = get().sessions.filter((s) => s.id !== sessionId);
    if (remaining.length === 0) {
      await get().createSession("新会话");
      return;
    }
    const nextActive =
      get().activeSessionId === sessionId
        ? remaining[0].id
        : get().activeSessionId;
    set({ sessions: remaining, activeSessionId: nextActive });
    if (nextActive && isTauriRuntime()) {
      const nodes = await tauriService.getSessionNodes(nextActive);
      set({ nodes });
    }
  },

  setPrompt(prompt) {
    set((s) => ({ composer: { ...s.composer, prompt } }));
  },

  updateParams(patch) {
    set((s) => ({
      composer: { ...s.composer, params: { ...s.composer.params, ...patch } },
    }));
  },

  addInputAssets(assets) {
    set((s) => {
      const existingIds = new Set(s.composer.inputAssets.map((a) => a.id));
      const merged = [
        ...s.composer.inputAssets,
        ...assets.filter((a) => !existingIds.has(a.id)),
      ].slice(0, 16);
      return { composer: { ...s.composer, inputAssets: merged } };
    });
  },

  removeInputAsset(assetId) {
    set((s) => ({
      composer: {
        ...s.composer,
        inputAssets: s.composer.inputAssets.filter((a) => a.id !== assetId),
      },
    }));
  },

  startRemixFromNode(node) {
    if (node.status !== "succeeded" || !node.output) return;
    set((s) => ({
      composer: {
        ...s.composer,
        remixFromNode: node,
      },
    }));
  },

  clearRemixSource() {
    set((s) => ({
      composer: { ...s.composer, remixFromNode: null },
    }));
  },

  async pickAndAttachImages() {
    if (!isTauriRuntime()) return;
    const paths = await tauriService.pickImageFiles();
    if (paths.length === 0) return;
    set({ importingAssets: true, importingCount: paths.length });
    try {
      const imported = await tauriService.importAssets(paths);
      get().addInputAssets(imported);
    } finally {
      set({ importingAssets: false, importingCount: 0 });
    }
  },

  async attachDroppedPaths(paths) {
    if (!isTauriRuntime() || paths.length === 0) return;
    const validPaths = paths.filter((p) =>
      /\.(png|jpe?g|webp)$/i.test(p.trim()),
    );
    if (validPaths.length === 0) return;
    set({ importingAssets: true, importingCount: validPaths.length });
    try {
      const imported = await tauriService.importAssets(validPaths);
      get().addInputAssets(imported);
    } finally {
      set({ importingAssets: false, importingCount: 0 });
    }
  },

  async submitCurrentDraft(maskPng = null) {
    const state = get();
    if (!state.activeSessionId) return null;
    if (state.getActiveRunningNode()) {
      throw new Error("当前会话有正在执行的任务，请等待完成或手动停止");
    }
    const prompt = state.composer.prompt.trim();
    const hasSkill = Boolean(state.composer.params.skillId);
    if (!prompt && !hasSkill) {
      throw new Error("请输入提示词或选择一个修图 Skill");
    }

    if (!isTauriRuntime()) {
      const effectiveDisplayPrompt = prompt || "按所选修图 Skill 精修";
      const seq = state.nodes.length + 1;
      const remix = state.composer.remixFromNode;
      const node: TaskNode = {
        id: `preview-node-${Date.now()}`,
        sessionId: state.activeSessionId,
        seq,
        parentNodeId: remix?.id ?? null,
        parentSeq: remix?.seq ?? null,
        inputAssets: state.composer.inputAssets,
        prompt: effectiveDisplayPrompt,
        hasMask: Boolean(maskPng && maskPng.length > 0),
        maskPath: null,
        params: { ...state.composer.params },
        status: "running",
        errorCode: null,
        errorMessage: null,
        provider: "preview",
        model: "gpt-image-1",
        createdAt: Date.now(),
        finishedAt: null,
        output: null,
      };
      const nextTitle = deriveSessionTitle(effectiveDisplayPrompt);
      set((s) => ({
        nodes: [...s.nodes, node],
        sessions: s.sessions.map((sess) =>
          sess.id === node.sessionId
            ? {
                ...sess,
                title: nextTitle,
                nodeCount: sess.nodeCount + 1,
                updatedAt: node.createdAt,
              }
            : sess,
        ),
        composer: {
          ...initialComposer(),
          params: s.composer.params,
        },
        progressByNodeId: {
          ...s.progressByNodeId,
          [node.id]: { stage: "generating", percent: 50 },
        },
      }));
      return node;
    }

    const created = await tauriService.submitNode({
      sessionId: state.activeSessionId,
      parentNodeId: state.composer.remixFromNode?.id ?? null,
      inputAssetIds: state.composer.inputAssets.map((a) => a.id),
      prompt,
      maskPng: maskPng ?? null,
      params: state.composer.params,
    });

    const nextTitle = deriveSessionTitle(created.prompt);
    set((s) => ({
      nodes: [...s.nodes, created],
      sessions: s.sessions.map((sess) =>
        sess.id === created.sessionId
          ? {
              ...sess,
              title: nextTitle,
              nodeCount: sess.nodeCount + 1,
              updatedAt: created.createdAt,
            }
          : sess,
      ),
      composer: {
        ...initialComposer(),
        params: s.composer.params,
      },
      progressByNodeId: {
        ...s.progressByNodeId,
        [created.id]: { stage: "queued", percent: 10 },
      },
    }));

    return created;
  },

  async retryNode(nodeId) {
    const state = get();
    if (state.getActiveRunningNode()) {
      throw new Error("当前会话有正在执行的任务，请等待完成或手动停止");
    }
    const target = state.nodes.find((n) => n.id === nodeId);
    if (!target) return null;

    if (!isTauriRuntime()) {
      const reopened: TaskNode = {
        ...target,
        status: "running",
        errorCode: null,
        errorMessage: null,
        finishedAt: null,
        output: null,
      };
      const nextTitle = deriveSessionTitle(reopened.prompt);
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === reopened.id ? reopened : n)),
        sessions: s.sessions.map((sess) =>
          sess.id === reopened.sessionId
            ? { ...sess, title: nextTitle, updatedAt: Date.now() }
            : sess,
        ),
        progressByNodeId: {
          ...s.progressByNodeId,
          [reopened.id]: { stage: "generating", percent: 40 },
        },
      }));
      return reopened;
    }

    const reopened = await tauriService.retryNode(nodeId);
    const nextTitle = deriveSessionTitle(reopened.prompt);
    set((s) => ({
      nodes: s.nodes.map((n) => (n.id === reopened.id ? reopened : n)),
      sessions: s.sessions.map((sess) =>
        sess.id === reopened.sessionId
          ? {
              ...sess,
              title: nextTitle,
              updatedAt: Date.now(),
            }
          : sess,
      ),
      progressByNodeId: {
        ...s.progressByNodeId,
        [reopened.id]: { stage: "queued", percent: 10 },
      },
    }));
    return reopened;
  },

  async stopActiveNode() {
    const active = get().getActiveRunningNode();
    if (!active) return;
    if (isTauriRuntime()) {
      await tauriService.stopNode(active.id);
    }
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === active.id
          ? { ...n, status: "canceled", finishedAt: Date.now() }
          : n,
      ),
    }));
  },

  highlightNode(nodeId) {
    set({ highlightedNodeId: nodeId });
    setTimeout(() => {
      if (get().highlightedNodeId === nodeId) {
        set({ highlightedNodeId: null });
      }
    }, 1800);
  },

  handleProgress(ev) {
    set((s) => ({
      progressByNodeId: {
        ...s.progressByNodeId,
        [ev.nodeId]: { stage: ev.stage, percent: ev.percent },
      },
    }));
  },

  handleDone(ev) {
    set((s) => {
      const nextProgress = { ...s.progressByNodeId };
      delete nextProgress[ev.node.id];
      return {
        nodes:
          s.activeSessionId === ev.sessionId
            ? s.nodes.map((n) => (n.id === ev.node.id ? ev.node : n))
            : s.nodes,
        progressByNodeId: nextProgress,
      };
    });
  },

  handleError(ev) {
    set((s) => {
      const nextProgress = { ...s.progressByNodeId };
      delete nextProgress[ev.nodeId];
      return {
        nodes:
          s.activeSessionId === ev.sessionId
            ? s.nodes.map((n) =>
                n.id === ev.nodeId
                  ? {
                      ...n,
                      status: "failed",
                      errorCode: ev.code,
                      errorMessage: ev.message,
                      finishedAt: Date.now(),
                    }
                  : n,
              )
            : s.nodes,
        progressByNodeId: nextProgress,
      };
    });
  },
}));
