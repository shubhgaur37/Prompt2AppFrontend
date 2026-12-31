import { useState, useEffect, useRef } from "react";
import { Play, Loader2, ExternalLink, RefreshCw, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, projectKey, ApiError } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";

import { RuntimeErrorAlert, RuntimeError } from "@/components/RuntimeErrorAlert";
import { PreviewWelcome } from "@/components/PreviewWelcome";
import type { PreviewFeedback } from "@/lib/types";

interface PreviewPanelProps {
  projectId: string;
  canDeploy: boolean;
  generatedPreview?: { url: string; generation: string } | null;
  previewFeedback?: PreviewFeedback | null;
  onDismissFeedback?: () => void;
  onAccessRevoked?: () => void;
  canFix: boolean;
  onFix: (errors: RuntimeError[]) => boolean;
}

// Match the backend preview.domain property in local development and deployed environments.
const previewDomain = import.meta.env.VITE_PREVIEW_DOMAIN ?? "localhost";

function previewAddress(value: string | null, projectId: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && url.origin !== window.location.origin
      && url.hostname === `project-${projectId}.${previewDomain}`
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function PreviewPanel({ projectId, canDeploy, generatedPreview, previewFeedback, onDismissFeedback, onAccessRevoked, canFix, onFix }: PreviewPanelProps) {
  const storageKey = projectKey("preview", projectId);
  const [previewUrl, setPreviewUrl] = useState(() => previewAddress(localStorage.getItem(storageKey), projectId));
  const [runtimeErrors, setRuntimeErrors] = useState<RuntimeError[]>([]);
  const [expiredReason, setExpiredReason] = useState<string | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);
  const [manualFailure, setManualFailure] = useState<string | null>(null);
  const [showReady, setShowReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const iframe = useRef<HTMLIFrameElement>(null);
  const deploymentRequest = useRef<AbortController | null>(null);
  const { toast } = useToast();
  const accessUnavailable = expiredReason === "ACCESS_UNAVAILABLE";
  const feedback: PreviewFeedback | null = accessUnavailable ? null : isDeploying ? { stage: "building" } :
    previewFeedback ?? (manualFailure ? { stage: "failed", message: manualFailure } : showReady ? { stage: "ready" } : null);

  useEffect(() => () => deploymentRequest.current?.abort(), []);

  useEffect(() => {
    if (previewFeedback?.stage) setManualFailure(null);
  }, [previewFeedback?.stage]);

  useEffect(() => {
    if (!showReady) return;
    const timer = window.setTimeout(() => setShowReady(false), 1100);
    return () => window.clearTimeout(timer);
  }, [showReady, revision]);

  const dismissFeedback = () => {
    setManualFailure(null);
    onDismissFeedback?.();
  };

  useEffect(() => {
    if (!generatedPreview || accessUnavailable) return;
    const address = previewAddress(generatedPreview.url, projectId);
    if (!address) return;
    localStorage.setItem(storageKey, address);
    setPreviewUrl(address);
    setExpiredReason(null);
    setRuntimeErrors([]);
    setShowReady(true);
    setRevision((value) => value + 1);
  }, [generatedPreview, projectId, storageKey, accessUnavailable]);

  useEffect(() => {
    if (!previewUrl) return;
    const origin = new URL(previewUrl).origin;
    function receive(event: MessageEvent) {
      if (!iframe.current || event.source !== iframe.current.contentWindow || event.origin !== origin) return;
      const data = event.data;
      const payload = data?.payload;
      if (data?.type !== "PreviewError" || typeof payload?.message !== "string") return;
      const error: RuntimeError = {
        message: payload.message.slice(0, 4000),
        stack: typeof payload.stack === "string" ? payload.stack.slice(0, 6000) : undefined,
        source: typeof data.subType === "string" ? data.subType.slice(0, 60) : undefined,
        filename: typeof payload.source === "string" ? payload.source.slice(0, 500) : undefined,
        lineno: Number.isInteger(payload.lineno) ? payload.lineno : undefined,
        colno: Number.isInteger(payload.colno) ? payload.colno : undefined,
        occurrences: 1,
      };
      // React may batch several messages, so use the latest state for every update.
      // Repeated errors increment their count instead of filling the list.
      setRuntimeErrors((previous) => {
        const index = previous.findIndex((item) => item.message === error.message &&
          item.source === error.source && item.filename === error.filename &&
          item.lineno === error.lineno && item.colno === error.colno);
        if (index === -1) return [...previous, error];
        return previous.map((item, i) => i === index
          ? { ...item, occurrences: item.occurrences + 1 }
          : item);
      });
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [previewUrl]);

  useEffect(() => {
    if (accessUnavailable) return;
    const controller = new AbortController();
    let checking = false;
    // Check on project open, even without a cached URL, so viewers can discover an active preview.
    // Polling for lifecycle events does not count as preview activity.
    const check = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        const status = await api.getPreviewStatus(projectId, controller.signal);
        if (controller.signal.aborted || isDeploying) return;
        if (status.active) {
          const address = previewAddress(status.previewUrl, projectId);
          if (address && address !== previewUrl) {
            localStorage.setItem(storageKey, address);
            setPreviewUrl(address);
            setExpiredReason(null);
            setRuntimeErrors([]);
          }
        } else if (previewUrl) {
          // The Redis route has expired. The reaper may still be running.
          localStorage.removeItem(storageKey);
          setPreviewUrl(null);
          setRuntimeErrors([]);
          setExpiredReason(status.expiredReason ?? "ROUTE_EXPIRED");
        } else if (status.expiredReason) {
          // The reaper may publish the expiry reason after the route disappears.
          setExpiredReason(status.expiredReason);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        // Access denial is different from a temporary API or network failure.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          localStorage.removeItem(storageKey);
          setPreviewUrl(null);
          setRuntimeErrors([]);
          setExpiredReason("ACCESS_UNAVAILABLE");
          deploymentRequest.current?.abort();
          setIsDeploying(false);
          // Let the workspace clear all project controls and cached content.
          onAccessRevoked?.();
        }
        // Temporary failures leave the preview visible for the next poll.
      } finally {
        checking = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 10000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [previewUrl, projectId, storageKey, revision, isDeploying, accessUnavailable, onAccessRevoked]);

  useEffect(() => {
    if (!previewUrl) return;
    let lastActivity = -Infinity;
    // User interaction with the editor also keeps its open preview alive.
    // There is deliberately no periodic heartbeat for an unattended browser tab.
    const reportActivity = (event: Event) => {
      if (!event.isTrusted || document.visibilityState === "hidden" || Date.now() - lastActivity < 1000) return;
      lastActivity = Date.now();
      void fetch(new URL("/__prompt2app/activity", previewUrl), {
        method: "POST", mode: "no-cors", credentials: "omit", keepalive: true,
      }).catch(() => {});
    };
    window.addEventListener("pointerdown", reportActivity, true);
    window.addEventListener("keydown", reportActivity, true);
    return () => {
      window.removeEventListener("pointerdown", reportActivity, true);
      window.removeEventListener("keydown", reportActivity, true);
    };
  }, [previewUrl]);

  const handleDeploy = async () => {
    if (!canDeploy || isDeploying || accessUnavailable) return;
    setIsDeploying(true);
    setManualFailure(null);
    setShowReady(false);
    onDismissFeedback?.();

    const controller = new AbortController();
    deploymentRequest.current = controller;
    try {
      const response = await api.deploy(projectId, controller.signal);
      // A completed request must not restore the preview after access is revoked.
      if (controller.signal.aborted) return;
      const address = previewAddress(response.previewUrl, projectId);
      if (!address) throw new Error("Invalid preview URL");
      localStorage.setItem(storageKey, address);
      setPreviewUrl(address);
      setExpiredReason(null);
      setShowReady(true);
      handleRefresh();
      toast({
        title: "Deployment successful",
        description: "Your preview is now ready",
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Something went wrong";
      setManualFailure(message);
      toast({
        title: "Deployment failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      if (deploymentRequest.current === controller) deploymentRequest.current = null;
      if (!controller.signal.aborted) setIsDeploying(false);
    }
  };

  const handleRefresh = () => {
    setRuntimeErrors([]);
    setRevision((v) => v + 1);
  };

  return (
    <div className="flex flex-col h-full bg-background">
      {/* URL Bar */}
      <div className="h-12 shrink-0 flex items-center gap-2 px-3 border-b border-border/50 bg-panel">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={handleRefresh}
            disabled={!previewUrl}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="flex-1 flex items-center h-8 px-3 rounded-md bg-muted/50 text-sm text-muted-foreground">
          <Globe className="w-3.5 h-3.5 mr-2 shrink-0" />
          <span className="truncate">
            {previewUrl || (accessUnavailable ? "Access unavailable" : canDeploy ? "Click 'Run Preview' to deploy" : "No active preview")}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {previewUrl && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => window.open(previewUrl, "_blank", "noopener,noreferrer")}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </Button>
          )}
          <Button
            onClick={handleDeploy}
            disabled={!canDeploy || isDeploying || accessUnavailable}
            size="sm"
            className="h-7 px-3 bg-primary hover:bg-primary/90 text-xs font-medium"
          >
            {isDeploying ? (
              <>
                <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                Deploying
              </>
            ) : (
              <>
                <Play className="w-3 h-3 mr-1.5" />
                Run Preview
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Preview Area */}
      <div className="relative flex-1 min-h-0 bg-[#1a1a1a]">
        {previewUrl && (
          <iframe
            key={revision}
            ref={iframe}
            src={previewUrl}
            className="w-full h-full border-0"
            title="Preview"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        )}
        {!previewUrl && !feedback && <PreviewWelcome expiredReason={expiredReason} canDeploy={canDeploy} />}
        {feedback && (
          <div className="absolute inset-0 z-10">
            <PreviewWelcome
              expiredReason={null}
              canDeploy={canDeploy}
              feedback={feedback}
              onDismiss={previewUrl ? dismissFeedback : undefined}
            />
          </div>
        )}
        {/* Anchor errors inside the preview area, away from the bottom-right deployment toast. */}
        {!feedback && <RuntimeErrorAlert
          errors={runtimeErrors}
          onDismiss={() => setRuntimeErrors([])}
          canFix={canFix && !isDeploying}
          onFix={(errors) => {
            if (canFix && onFix(errors)) setRuntimeErrors([]);
          }}
        />}
      </div>
    </div>
  );
}
