import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatHistory, generatedFiles, parseEvents, savedTurn, readPlatformEvent, type DisplayMessage } from "@/lib/chat";
import type { ChatEvent, ChatMessage, PreviewFeedback } from "@/lib/types";

type Phase = "loading" | "idle" | "streaming" | "saving" | "building" | "repairing" | "refreshing" | "error";

export function useProjectChat(projectId: string, editable: boolean) {
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<DisplayMessage[]>([]);
  const [phase, setPhase] = useState<Phase>("loading");
  const [latestGenerationSaved, setLatestGenerationSaved] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);
  const stoppable = useRef(false);
  const [generatedPreview, setGeneratedPreview] = useState<{ url: string; generation: string } | null>(null);
  const [live, setLive] = useState("");
  const [liveThought, setLiveThought] = useState<ChatEvent | null>(null);
  const [error, setError] = useState("");
  const [terminalFeedback, setTerminalFeedback] = useState<PreviewFeedback | null>(null);

  useEffect(() => {
    const load = new AbortController();
    setPhase("loading");
    setError("");
    setTerminalFeedback(null);
    api
      .getChatHistory(projectId, load.signal)
      .then((rows) => {
        if (load.signal.aborted) return;
        setHistory(rows);
        setPhase("idle");
      })
      .catch(() => {
        if (load.signal.aborted) return;
        setError("Could not load chat history.");
        setPhase("error");
      });
    return () => {
      load.abort();
      active.current?.abort();
      active.current = null;
    };
  }, [projectId, attempt]);

  const saved = useMemo(() => formatHistory(history), [history]);
  const events = useMemo(() => {
    const parsed = parseEvents(live);
    return liveThought ? [liveThought, ...parsed] : parsed;
  }, [live, liveThought]);
  const drafts = useMemo(() => generatedFiles(events), [events]);
  const snapshots = useMemo(
    () => generatedFiles(saved.flatMap((m) => (m.role === "assistant" ? (m.events ?? []) : []))),
    [saved],
  );
  const messages = useMemo(
    () => [...saved, ...pending.map((m) => (m.status === "streaming" ? { ...m, content: live, events } : m))],
    [saved, pending, live, events],
  );

  const send = useCallback(
    (text: string) => {
      const prompt = text.trim();
      if (!editable || !prompt || phase !== "idle" || active.current) return false;
      const controller = new AbortController();
      active.current = controller;
      stoppable.current = true;
      const { signal } = controller;
      const id = "local-" + Date.now();
      const known = new Set(history.map((row) => row.id));
      // Disable deployment until this generation's save is confirmed.
      setLatestGenerationSaved(false);
      setPhase("streaming");
      setError("");
      setTerminalFeedback(null);
      setLive("");
      setLiveThought(null);
      setPending((prev) => [
        ...prev,
        { id, role: "user", content: prompt },
        { id: id + "-reply", role: "assistant", status: "streaming", content: "" },
      ]);

      let buffer = "";
      let frame = 0;
      let thought: ChatEvent | null = null;
      let previewUrl: string | undefined;
      let buildFailure: string | undefined;
      const run = async () => {
        let streamed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const startedAt = performance.now();
          await api.streamChat(projectId, prompt, signal, (chunk) => {
            buffer += chunk;
            const event = readPlatformEvent(chunk);
            // Measure the browser's initial wait once, before saving/building/repair starts.
            // The persisted backend TTFT replaces this live estimate when history is fetched.
            if (!thought && !event && chunk.length > 0 && stoppable.current && !signal.aborted) {
              const seconds = Math.floor((performance.now() - startedAt) / 1000);
              thought = { type: "THOUGHT", sequenceOrder: 0, content: `Thought for ${seconds}s` };
              setLiveThought(thought);
            }
            if (event?.type === "status") {
              const next = event.content.toLowerCase();
              if (next === "saving" || next === "building" || next === "repairing") {
                stoppable.current = false;
                setPhase(next);
              }
            } else if (event?.type === "preview") {
              previewUrl = event.content;
              buildFailure = undefined;
              setTerminalFeedback(null);
            } else if (event?.type === "build-failed") {
              previewUrl = undefined;
              buildFailure = event.content;
              setTerminalFeedback({ stage: "failed", message: event.content });
            }
            if (!frame)
              frame = requestAnimationFrame(() => {
                frame = 0;
                if (!signal.aborted) setLive(buffer);
              });
          });
          if (signal.aborted) throw signal.reason;
          cancelAnimationFrame(frame);
          setLive(buffer);
          streamed = true;
          setPhase("refreshing");

          // SSE completes after persistence. Fetch history once to confirm the saved turn.
          // A matching pair also confirms the stream did not end before the save.
          timer = setTimeout(() => controller.abort(), 10000);
          const rows = await api.getChatHistory(projectId, signal);
          if (signal.aborted) throw signal.reason;
          if (!savedTurn(rows, known, prompt)) throw new Error("Save not confirmed.");
          setHistory(rows);
          setPending([]);
          setLatestGenerationSaved(true);
          if (buildFailure) setError(buildFailure);
          if (previewUrl) setGeneratedPreview({ url: previewUrl, generation: id });
        } catch (cause) {
          if (active.current !== controller) return;
          const status = streamed ? "unconfirmed" : signal.aborted ? "stopped" : "failed";
          const failureMessage = cause instanceof Error ? cause.message : "Chat request failed.";
          if (status === "failed") setError(failureMessage);
          // Keep the terminal feedback visible after the stream returns to idle.
          setTerminalFeedback(status === "stopped"
            ? { stage: "stopped" }
            : { stage: "failed", message: buildFailure ?? (status === "unconfirmed" ? "Could not confirm the saved chat and files." : failureMessage) });
          setPending((prev) =>
            prev.map((m) =>
              m.id === id + "-reply"
                ? {
                    ...m,
                    status,
                    content: buffer,
                    events: [...(thought ? [thought] : []), ...parseEvents(buffer).filter((e) => e.type !== "FILE_EDIT")],
                  }
                : m,
            ),
          );
        } finally {
          clearTimeout(timer);
          cancelAnimationFrame(frame);
          if (active.current === controller) {
            stoppable.current = false;
            active.current = null;
            setLive("");
            setLiveThought(null);
            setPhase("idle");
          }
        }
      };
      void run();
      return true;
    },
    [projectId, editable, phase, history],
  );

  // Use the real SSE lifecycle. The first text chunk also creates the THOUGHT event.
  const previewFeedback: PreviewFeedback | null = terminalFeedback ?? (
    phase === "streaming" ? { stage: liveThought ? "generating" : "thinking" } :
    phase === "saving" || phase === "building" || phase === "repairing" || phase === "refreshing" ? { stage: phase } : null
  );

  return {
    messages,
    phase,
    previewFeedback,
    dismissPreviewFeedback: () => setTerminalFeedback(null),
    generatedPreview,
    // Idle allows another chat request. Preview also requires a confirmed save.
    canDeploy: editable && phase === "idle" && latestGenerationSaved,
    send,
    error,
    drafts,
    snapshots,
    retry: () => setAttempt((n) => n + 1),
    stop: () => {
      if (stoppable.current) active.current?.abort();
    },
  };
}
