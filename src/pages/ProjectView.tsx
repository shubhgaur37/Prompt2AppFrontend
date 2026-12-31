import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate, Navigate } from "react-router-dom";
import { Code, Sparkles, LogOut, ArrowLeft, MoreVertical, Trash, Edit, Download, Loader2 } from "lucide-react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { ChatPanel } from "@/components/ChatPanel";
import { CodePanel } from "@/components/CodePanel";
import { PreviewPanel } from "@/components/PreviewPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, ApiError, canEdit, canDelete, projectKey, isAuthenticated, removeAuthToken, getUserInfo, removeUserInfo } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

import { useProjectChat } from "@/hooks/use-project-chat";
import type { RuntimeError } from "@/components/RuntimeErrorAlert";
import { generateGradient, cn } from "@/lib/utils";
import { ProjectResponse } from "@/lib/types";
import { ShareDialog } from "@/components/ShareDialog";

type ViewMode = "code" | "preview";

export function ProjectView() {
  const { projectId } = useParams<{ projectId: string }>();
  if (!isAuthenticated()) return <Navigate to="/login" replace />;
  if (!projectId || !/^[1-9]\d*$/.test(projectId) || !Number.isSafeInteger(Number(projectId))) {
    return <Navigate to="/projects" replace />;
  }
  return <Workspace key={projectId} projectId={projectId} />;
}

function Workspace({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const [accessRevoked, setAccessRevoked] = useState(false);
  const handleAccessRevoked = useCallback(() => {
    localStorage.removeItem(projectKey("preview", projectId));
    localStorage.removeItem(projectKey("tabs", projectId));
    localStorage.removeItem(projectKey("tabs", projectId) + ":active");
    setAccessRevoked(true);
  }, [projectId]);

  // Unmount the editor on access denial. This clears the loaded chat, code,
  // role and dialogs, and the chat hook aborts an in-progress browser request.
  if (accessRevoked) {
    return (
      <main className="grid min-h-screen place-content-center gap-4 px-6 text-center">
        <h1 className="text-2xl font-semibold">Access unavailable.</h1>
        <p role="alert" className="text-muted-foreground">You no longer have access to this project.</p>
        <Button onClick={() => navigate("/projects")}>Back to projects</Button>
      </main>
    );
  }
  return <ProjectWorkspace projectId={projectId} onAccessRevoked={handleAccessRevoked} />;
}

function ProjectWorkspace({ projectId, onAccessRevoked }: { projectId: string; onAccessRevoked: () => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [viewMode, setViewMode] = useState<ViewMode>("preview");
  const [project, setProject] = useState<ProjectResponse | null>(null);
  const [loadError, setLoadError] = useState("");
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [downloading, setDownloading] = useState(false);
  const downloadRequest = useRef<AbortController | null>(null);
  useEffect(() => () => downloadRequest.current?.abort(), []);
  const editable = canEdit(project?.role);
  const chat = useProjectChat(projectId, editable);
  const busy = ["streaming", "saving", "building", "repairing", "refreshing"].includes(chat.phase);

  useEffect(() => {
    let current = true;
    Promise.all([api.getProject(projectId), api.getMyRole(projectId)])
      .then(([data, role]) => {
        if (current) setProject({ ...data, role });
      })
      .catch((error) => {
        if (!current) return;
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          onAccessRevoked();
        } else {
          setLoadError(error.message || "Could not open project.");
        }
      });
    return () => {
      current = false;
    };
  }, [projectId, onAccessRevoked]);

  const handleLogout = () => {
    removeAuthToken();
    removeUserInfo();
    navigate("/login");
  };

  const handleDownload = async () => {
    if (!project || busy || downloading) return;
    setDownloading(true);
    const controller = new AbortController();
    downloadRequest.current = controller;
    try {
      const archive = await api.downloadProject(projectId, controller.signal);
      if (controller.signal.aborted) return;
      // Download an authenticated response as a ZIP without navigating away from the editor.
      const url = URL.createObjectURL(archive);
      const link = document.createElement("a");
      link.href = url;
      link.download = `project-${projectId}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (controller.signal.aborted) return;
      toast({ title: "Download failed", description: error instanceof Error ? error.message : "Could not download project", variant: "destructive" });
    } finally {
      if (downloadRequest.current === controller) downloadRequest.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  };

  const handleFixErrors = (errors: RuntimeError[]) => {
    const diagnostics = errors.map((error, index) => `${index + 1}. ${error.source || "Runtime error"}
Error Message: ${error.message}
${error.filename ? `File: ${error.filename}` : ""}
${error.lineno ? `Line: ${error.lineno}` : ""}
${error.colno ? `Column: ${error.colno}` : ""}
${error.occurrences > 1 ? `Occurrences: ${error.occurrences}` : ""}

Stack Trace:
${error.stack || "No stack trace available"}`).join("\n\n");

    const prompt = `I encountered ${errors.length} runtime ${errors.length === 1 ? "error" : "errors"} in my application:

${diagnostics}

Please analyze these errors together, identify their root causes and fix the code to resolve them.`;

    return chat.send(prompt);
  };

  const handleDeleteProject = async () => {
    if (!canDelete(project?.role) || busy) return;
    if (!confirm("Are you sure you want to delete this project? This action cannot be undone.")) return;

    try {
      await api.deleteProject(projectId);
      localStorage.removeItem(projectKey("preview", projectId));
      navigate("/projects");
      toast({ title: "Success", description: "Project deleted successfully" });
    } catch (error) {
      console.error("Failed to delete:", error);
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to delete project", variant: "destructive" });
    }
  };

  const openRenameDialog = () => {
    if (project) {
      setRenameName(project.name);
      setIsRenameDialogOpen(true);
    }
  };

  const handleRenameSubmit = async () => {
    if (!projectId || !renameName.trim()) return;

    try {
      const updated = await api.updateProject(projectId, renameName);
      setProject((prev) => (prev ? { ...prev, name: updated.name } : null));
      setIsRenameDialogOpen(false);
      toast({ title: "Success", description: "Project renamed successfully" });
    } catch (error) {
      console.error("Failed to rename:", error);
      toast({ title: "Error", description: "Failed to rename project", variant: "destructive" });
    }
  };

  if (loadError)
    return (
      <main className="grid min-h-screen place-content-center gap-4">
        <p role="alert">{loadError}</p>
        <Button onClick={() => navigate("/projects")}>Back to projects</Button>
      </main>
    );

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-background">
      {/* Header */}
      <header className="h-12 shrink-0 border-b border-border/50 bg-panel flex items-center justify-between px-3">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Back to projects"
            onClick={() => navigate("/projects")}
          >
            <ArrowLeft className="w-4 h-4" />
          </Button>
          {project ? (
            <>
              <div className="w-7 h-7 rounded-sm shadow-sm" style={generateGradient(project.name)} />
              <span className="font-semibold text-sm">{project.name}</span>
            </>
          ) : (
            <>
              <div className="w-7 h-7 rounded-lg bg-primary/20 flex items-center justify-center">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
              </div>
              <span className="font-semibold text-sm">Loading...</span>
            </>
          )}
          {editable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-6 w-6 ml-2 text-muted-foreground">
                  <MoreVertical className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={openRenameDialog}>
                  <Edit className="w-4 h-4 mr-2" />
                  Rename
                </DropdownMenuItem>
                {canDelete(project?.role) && (
                  <DropdownMenuItem
                    className="text-red-500 focus:text-red-500"
                    disabled={busy}
                    onClick={handleDeleteProject}
                  >
                    <Trash className="w-4 h-4 mr-2" />
                    Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className="flex items-center gap-1">
          {/* View Mode Toggle */}
          <div className="flex items-center bg-muted/30 rounded-lg p-0.5 mx-2">
            <button
              onClick={() => setViewMode("preview")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-all rounded-md ${
                viewMode === "preview"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Sparkles className="w-3 h-3" />
              Preview
            </button>
            <button
              onClick={() => setViewMode("code")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-all rounded-md ${
                viewMode === "code"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Code className="w-3 h-3" />
              Code
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {project && (
            <div className="flex items-center gap-2 px-2 py-1 bg-muted/30 rounded-full border border-border/50">
              <Avatar className="h-6 w-6 border border-primary/20">
                <AvatarFallback className="text-[10px] bg-primary/10 text-primary font-semibold">
                  {(() => {
                    const userInfo = getUserInfo();
                    if (userInfo?.name) {
                      return userInfo.name.charAt(0).toUpperCase();
                    }
                    return "U";
                  })()}
                </AvatarFallback>
              </Avatar>
              {project.role && (
                <span
                  className={cn(
                    "text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded",
                    project.role === "OWNER"
                      ? "bg-primary/10 text-primary"
                      : project.role === "EDITOR"
                        ? "bg-amber-500/10 text-amber-600"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {project.role}
                </span>
              )}
            </div>
          )}

          {project && (
            <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5"
              onClick={handleDownload} disabled={busy || downloading} aria-label="Download codebase">
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Download</span>
            </Button>
          )}
          {project?.role === "OWNER" && (
            <ShareDialog
              projectId={projectId}
              trigger={
                <Button variant="outline" size="sm" className="h-8 text-xs">
                  Share
                </Button>
              }
            />
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
          >
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden">
        <ResizablePanelGroup direction="horizontal" className="h-full">
          {/* Chat Panel */}
          <ResizablePanel defaultSize={35} minSize={25} maxSize={50}>
            <div className="h-full border-r border-border/50 bg-panel">
              <ChatPanel chat={chat} readOnly={!editable} />
            </div>
          </ResizablePanel>

          <ResizableHandle className="w-px bg-border/50 hover:bg-primary/50 transition-colors" />

          {/* Code/Preview Panel */}
          <ResizablePanel defaultSize={65} minSize={50} maxSize={75}>
            <div className="h-full">
              <div className="h-full relative">
                <div className={cn("h-full absolute inset-0", viewMode !== "code" && "hidden")}>
                  <CodePanel projectId={projectId} drafts={chat.drafts} snapshots={chat.snapshots} />
                </div>
                <div className={cn("h-full absolute inset-0", viewMode !== "preview" && "hidden")}>
                  <PreviewPanel
                    key={projectId}
                    projectId={projectId}
                    canDeploy={chat.canDeploy}
                    generatedPreview={chat.generatedPreview}
                    previewFeedback={chat.previewFeedback}
                    onDismissFeedback={chat.dismissPreviewFeedback}
                    onAccessRevoked={onAccessRevoked}
                    canFix={editable && chat.phase === "idle"}
                    onFix={handleFixErrors}
                  />
                </div>
              </div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      {/* Rename Dialog */}
      <Dialog open={isRenameDialogOpen} onOpenChange={setIsRenameDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Input
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleRenameSubmit()}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsRenameDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleRenameSubmit}
              disabled={!renameName.trim() || renameName === project?.name}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
