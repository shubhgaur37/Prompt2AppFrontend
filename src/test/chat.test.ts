import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useProjectChat } from "@/hooks/use-project-chat";
import { api } from "@/lib/api";
import type { ChatMessage } from "@/lib/types";

afterEach(() => {
  vi.restoreAllMocks();
});

it("blocks concurrent sends until the server returns the committed pair", async () => {
  const rows: ChatMessage[] = [
    { id: 1, role: "USER", content: "edit" },
    {
      id: 2,
      role: "ASSISTANT",
      content: "--ASSISTANT MESSAGE--",
      chatEvents: [
        { type: "THOUGHT", sequenceOrder: 0, content: "Thought for 2s" },
        { type: "FILE_EDIT", sequenceOrder: 1, filePath: "a.ts", content: "  code" },
      ],
    },
  ];
  let resolveHistory: (messages: ChatMessage[]) => void;
  const refresh = new Promise<ChatMessage[]>((resolve) => { resolveHistory = resolve; });
  const history = vi
    .spyOn(api, "getChatHistory")
    .mockResolvedValueOnce([])
    .mockReturnValueOnce(refresh);
  let receiveChunk: (chunk: string) => void;
  let finishStream: () => void;
  const stream = vi.spyOn(api, "streamChat").mockImplementation((_, __, ___, receive) =>
    new Promise<void>((resolve) => {
      receiveChunk = receive;
      finishStream = resolve;
    }),
  );
  const { result } = renderHook(() => useProjectChat("1", true));
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  expect(result.current.canDeploy).toBe(true);
  await act(async () => {
    expect(result.current.send("edit")).toBe(true);
    expect(result.current.send("duplicate")).toBe(false);
  });
  expect(result.current.phase).toBe("streaming");
  expect(result.current.canDeploy).toBe(false);
  act(() => receiveChunk('<message phase="start">Working on it</message>'));
  await waitFor(() => expect(result.current.messages[1].events?.[0].content).toMatch(/^Thought for \d+s$/));
  await waitFor(() => expect(result.current.messages[1].events?.[1].content).toBe("Working on it"));
  act(() => receiveChunk('<file path="a.ts">\n  code\n</file>'));
  await waitFor(() => expect(result.current.drafts.get("a.ts")).toBe("  code"));
  expect(history).toHaveBeenCalledTimes(1); // Live output needs no history fetch.
  await act(async () => finishStream());
  expect(result.current.phase).toBe("refreshing");
  expect(result.current.canDeploy).toBe(false);
  expect(result.current.send("repair")).toBe(false);
  expect(result.current.drafts.get("a.ts")).toBe("  code");
  await act(async () => resolveHistory(rows));
  expect(result.current.phase).toBe("idle");
  expect(result.current.canDeploy).toBe(true);
  expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2"]);
  expect(result.current.messages[1].events?.filter((e) => e.type === "THOUGHT").map((e) => e.content)).toEqual(["Thought for 2s"]);
  expect(result.current.snapshots.get("a.ts")).toBe("  code");
  expect(result.current.drafts.size).toBe(0);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(history).toHaveBeenCalledTimes(2); // Initial load and one refresh.
});

it("prevents viewer sends and aborts the editor's request on Stop", async () => {
  vi.spyOn(api, "getChatHistory").mockResolvedValue([]);
  vi.spyOn(api, "streamChat").mockImplementation(
    (_, __, signal) =>
      new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  const { result, rerender } = renderHook((editable) => useProjectChat("4", editable), {
    initialProps: false,
  });
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  expect(result.current.canDeploy).toBe(false);
  expect(result.current.send("edit")).toBe(false);
  rerender(true);
  expect(result.current.canDeploy).toBe(true);
  act(() => {
    result.current.send("change");
  });
  expect(result.current.phase).toBe("streaming");
  expect(result.current.canDeploy).toBe(false);
  await act(async () => result.current.stop());
  expect(result.current.phase).toBe("idle");
  expect(result.current.canDeploy).toBe(false);
  expect(result.current.messages[1].status).toBe("stopped");
});

it("keeps deployment disabled after a failed generation until a later save succeeds", async () => {
  vi.spyOn(api, "getChatHistory").mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 1, role: "USER", content: "retry" },
    { id: 2, role: "ASSISTANT", content: "--ASSISTANT MESSAGE--" },
  ]);
  vi.spyOn(api, "streamChat").mockRejectedValueOnce(new Error("stream failed")).mockResolvedValueOnce(undefined);
  const { result } = renderHook(() => useProjectChat("1", true));
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  await act(async () => { expect(result.current.send("edit")).toBe(true); });
  expect(result.current.phase).toBe("idle");
  expect(result.current.canDeploy).toBe(false);
  expect(result.current.messages[1].status).toBe("failed");
  await act(async () => { expect(result.current.send("retry")).toBe(true); });
  expect(result.current.phase).toBe("idle");
  expect(result.current.canDeploy).toBe(true);
});

it("keeps deployment disabled if the stream ends without a new saved pair", async () => {
  const history = vi.spyOn(api, "getChatHistory").mockResolvedValue([]);
  vi.spyOn(api, "streamChat").mockResolvedValue(undefined);
  const { result } = renderHook(() => useProjectChat("1", true));
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  await act(async () => { expect(result.current.send("edit")).toBe(true); });
  expect(result.current.phase).toBe("idle");
  expect(result.current.canDeploy).toBe(false);
  expect(result.current.messages[1].status).toBe("unconfirmed");
  expect(history).toHaveBeenCalledTimes(2);
});


it("disables Stop during automatic build and opens the confirmed preview", async () => {
  vi.spyOn(api, "getChatHistory").mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 1, role: "USER", content: "edit" },
    { id: 2, role: "ASSISTANT", content: "--ASSISTANT MESSAGE--",
      chatEvents: [{ type: "THOUGHT", sequenceOrder: 0, content: "Thought for 1s" }] },
  ]);
  let receive: (chunk: string) => void;
  let finish: () => void;
  let requestSignal: AbortSignal;
  vi.spyOn(api, "streamChat").mockImplementation((_, __, signal, onText) => {
    requestSignal = signal;
    receive = onText;
    return new Promise<void>((resolve) => { finish = resolve; });
  });
  const { result } = renderHook(() => useProjectChat("3", true));
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  act(() => { result.current.send("edit"); });
  expect(result.current.previewFeedback?.stage).toBe("thinking");
  act(() => receive('<message phase="start">Working on the app</message>'));
  await waitFor(() => expect(result.current.messages[1].events?.[0].type).toBe("THOUGHT"));
  expect(result.current.previewFeedback?.stage).toBe("generating");
  act(() => receive('<status>SAVING</status>'));
  expect(result.current.previewFeedback?.stage).toBe("saving");
  act(() => receive('<status>BUILDING</status>'));
  expect(result.current.phase).toBe("building");
  expect(result.current.previewFeedback?.stage).toBe("building");
  act(() => result.current.stop());
  expect(requestSignal.aborted).toBe(false);
  act(() => receive('<error filename="src/App.tsx">Invalid &lt;import&gt;</error>'));
  act(() => receive('<repair>Fixing import</repair>'));
  act(() => receive('<status>REPAIRING</status>'));
  expect(result.current.phase).toBe("repairing");
  expect(result.current.previewFeedback?.stage).toBe("repairing");
  expect(result.current.canDeploy).toBe(false);
  await waitFor(() => expect(result.current.messages[1].events?.find((e) => e.type === "BUILD_ERROR")?.content).toBe("Invalid <import>"));
  expect(result.current.messages[1].events?.find((e) => e.type === "BUILD_ERROR")?.filePath).toBe("src/App.tsx");
  expect(result.current.messages[1].events?.filter((e) => e.type === "THOUGHT")).toHaveLength(1);
  act(() => receive('<preview>http://project-3.localhost:8090</preview>'));
  await act(async () => finish());
  expect(result.current.phase).toBe("idle");
  expect(result.current.generatedPreview?.url).toBe("http://project-3.localhost:8090");
  expect(result.current.messages[1].events?.filter((e) => e.type === "THOUGHT").map((e) => e.content)).toEqual(["Thought for 1s"]);
});

it("keeps terminal build feedback visible after the chat stream completes", async () => {
  vi.spyOn(api, "getChatHistory").mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 1, role: "USER", content: "edit" },
    { id: 2, role: "ASSISTANT", content: "--ASSISTANT MESSAGE--" },
  ]);
  vi.spyOn(api, "streamChat").mockImplementation(async (_, __, ___, receive) => {
    receive('<message phase="start">Generating</message>');
    receive('<status>BUILDING</status>');
    receive('<build-failed>Build failed after repair.</build-failed>');
  });
  const { result } = renderHook(() => useProjectChat("3", true));
  await waitFor(() => expect(result.current.phase).toBe("idle"));
  await act(async () => { result.current.send("edit"); });
  expect(result.current.phase).toBe("idle");
  expect(result.current.previewFeedback).toEqual({ stage: "failed", message: "Build failed after repair." });
  expect(result.current.canDeploy).toBe(true);
  act(() => result.current.dismissPreviewFeedback());
  expect(result.current.previewFeedback).toBeNull();
});
