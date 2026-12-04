import { useEffect, useMemo, useRef, useState } from "react";
import { FileTree } from "./FileTree";
import { CodeEditor } from "./CodeEditor";
import { FileTabs } from "./FileTabs";
import { api, projectKey, buildFileTree } from "@/lib/api";

interface CodePanelProps {
  projectId: string;
  drafts: Map<string, string>;
  snapshots: Map<string, string>;
}

export function CodePanel({ projectId, drafts, snapshots }: CodePanelProps) {
  const key = projectKey("tabs", projectId);
  const [tabs, setTabs] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(saved) && saved.every((path) => typeof path === "string")) return saved;
    } catch {
      /* Ignore obsolete local state. */
    }
    return [];
  });
  const [active, setActive] = useState<string | null>(() => localStorage.getItem(key + ":active"));
  const [paths, setPaths] = useState<string[]>([]);
  const [treeError, setTreeError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [file, setFile] = useState<{ path: string; content: string; warning?: string }>();
  const [retry, setRetry] = useState(0);
  const initialSelection = useRef(!tabs.length);

  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(tabs));
    if (active) localStorage.setItem(key + ":active", active);
    else localStorage.removeItem(key + ":active");
  }, [tabs, active, key]);

  useEffect(() => {
    let current = true;
    api
      .getFiles(projectId)
      .then((list) => {
        if (!current) return;
        setTreeError(false);
        setPaths(list);
        if (initialSelection.current) {
          initialSelection.current = false;
          const entry = [
            "src/pages/Index.tsx",
            "pages/Index.tsx",
            "src/App.tsx",
            "src/main.tsx",
            "App.tsx",
          ].find((path) => list.includes(path));
          if (entry) {
            setActive((prev) => prev ?? entry);
            setTabs((prev) => (prev.length ? prev : [entry]));
          }
        }
      })
      .catch(() => {
        if (current) setTreeError(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [projectId, snapshots, retry]);

  const files = useMemo(() => buildFileTree([...paths, ...drafts.keys()]), [paths, drafts]);
  const draft = active ? drafts.get(active) : undefined;
  const previewing = draft !== undefined;
  useEffect(() => {
    if (!active || previewing) return;
    const controller = new AbortController();
    setFile(undefined);
    api
      .getFileContent(projectId, active, controller.signal)
      .then((content) => {
        if (!controller.signal.aborted) setFile({ path: active, content });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        const snapshot = snapshots.get(active);
        setFile({
          path: active,
          content: snapshot ?? "",
          warning:
            snapshot !== undefined
              ? "Live file unavailable. Showing the last copy from your chat, which may be outdated."
              : "Could not load this file from the server.",
        });
      });
    return () => controller.abort();
  }, [active, previewing, projectId, snapshots, retry]);

  function select(path: string) {
    setTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActive(path);
  }
  function close(path: string) {
    const remaining = tabs.filter((name) => name !== path);
    setTabs(remaining);
    if (active === path) setActive(remaining[Math.min(tabs.indexOf(path), remaining.length - 1)] ?? null);
  }

  const current = file?.path === active ? file : undefined;
  return (
    <div className="flex h-full">
      <div className="w-56 shrink-0 border-r border-border/50 overflow-y-auto bg-panel">
        <div className="panel-header flex justify-between items-center">
          <span className="text-sm font-medium">Files</span>
          <button className="text-xs text-primary" onClick={() => setRetry((n) => n + 1)}>
            Refresh
          </button>
        </div>
        {treeError && (
          <p role="alert" className="p-3 text-sm text-red-400">
            File list unavailable.
          </p>
        )}
        <FileTree files={files} selectedPath={active} onSelectFile={select} isLoading={loading} />
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        <FileTabs openTabs={tabs} activeTab={active} onSelectTab={select} onCloseTab={close} />
        {(previewing || current?.warning) && (
          <p role="status" className="p-2 text-xs text-amber-300">
            {previewing ? "Live draft · Save pending" : current?.warning}
          </p>
        )}
        <div className="flex-1 overflow-hidden">
          <CodeEditor
            content={draft ?? current?.content ?? ""}
            filePath={active}
            isLoading={!!active && !previewing && !current}
          />
        </div>
      </div>
    </div>
  );
}
