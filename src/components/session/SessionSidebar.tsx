import { useState } from "react";
import {
  FolderKanban,
  Images,
  Layers,
  ListTodo,
  MessageSquare,
  Plus,
  Settings,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";

export type AppRoute = "sessions" | "library" | "batch" | "queue";

interface SessionSidebarProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenSettings: () => void;
}

const NAV_ITEMS: Array<{
  id: AppRoute;
  label: string;
  icon: typeof MessageSquare;
}> = [
  { id: "sessions", label: "创作会话", icon: MessageSquare },
  { id: "library", label: "素材库", icon: Images },
  { id: "batch", label: "批量生产", icon: FolderKanban },
  { id: "queue", label: "全局队列", icon: ListTodo },
];

export function SessionSidebar({
  activeRoute,
  onNavigate,
  onOpenSettings,
}: SessionSidebarProps) {
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const selectSession = useSessionStore((s) => s.selectSession);
  const createSession = useSessionStore((s) => s.createSession);
  const renameSession = useSessionStore((s) => s.renameSession);
  const deleteSession = useSessionStore((s) => s.deleteSession);
  const hasApiKey = useSettingsStore((s) => s.hasApiKey);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const commitRename = async () => {
    if (editingId && editingTitle.trim()) {
      await renameSession(editingId, editingTitle);
    }
    setEditingId(null);
  };

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-border-subtle bg-app select-none">
      {/* Brand header */}
      <div className="flex h-12 items-center justify-between border-b border-border-subtle px-3.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-[5px] border border-border-default bg-surface">
            <Layers className="h-3.5 w-3.5 text-fg-primary" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-fg-primary">
            Photnt
          </span>
        </div>
        <span className="rounded-[4px] border border-border-default bg-surface px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
          v0.1
        </span>
      </div>

      {/* Primary navigation */}
      <nav className="border-b border-border-subtle p-2 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                active
                  ? "bg-active text-fg-primary"
                  : "text-fg-secondary hover:bg-hover hover:text-fg-primary",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* New session action */}
      <div className="p-2.5 pb-1.5">
        <Button
          variant="primary"
          size="md"
          className="w-full justify-center"
          onClick={() => {
            onNavigate("sessions");
            void createSession();
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          新建会话
        </Button>
      </div>

      {/* Session list */}
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        <div className="mb-1.5 mt-1 px-2 text-[11px] font-medium text-fg-muted">
          最近会话
        </div>
        <div className="space-y-0.5">
          {sessions.map((session) => {
            const active =
              activeRoute === "sessions" && session.id === activeSessionId;
            const isEditing = editingId === session.id;
            return (
              <div
                key={session.id}
                onClick={() => {
                  if (!isEditing) {
                    onNavigate("sessions");
                    void selectSession(session.id);
                  }
                }}
                onDoubleClick={() => {
                  setEditingId(session.id);
                  setEditingTitle(session.title);
                }}
                className={cn(
                  "group flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-xs transition-colors cursor-pointer",
                  active
                    ? "bg-active text-fg-primary"
                    : "text-fg-secondary hover:bg-hover hover:text-fg-primary",
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                  {isEditing ? (
                    <Input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => void commitRename()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename();
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      className="h-6 px-1.5 text-xs"
                    />
                  ) : (
                    <span className="truncate font-medium">
                      {session.title}
                    </span>
                  )}
                </div>

                {!isEditing && (
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-fg-muted tabular-nums">
                      {session.nodeCount}
                    </span>
                    <button
                      type="button"
                      title="删除会话"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteSession(session.id);
                      }}
                      className="hidden h-5 w-5 items-center justify-center rounded-[4px] text-fg-muted hover:bg-surface hover:text-danger group-hover:inline-flex cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom settings trigger */}
      <div className="border-t border-border-subtle p-2.5">
        <Button
          variant="ghost"
          size="md"
          onClick={onOpenSettings}
          className="w-full justify-between px-2.5"
        >
          <span className="flex items-center gap-2">
            <Settings className="h-3.5 w-3.5" />
            设置与 Provider
          </span>
          {!hasApiKey && (
            <span
              title="尚未配置 API Key"
              className="h-2 w-2 rounded-full bg-warning"
            />
          )}
        </Button>
      </div>
    </aside>
  );
}
