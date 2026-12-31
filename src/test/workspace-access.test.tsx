import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectView } from "@/pages/ProjectView";
import { api, ApiError, projectKey } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("unmounts the editor, clears cached project state and aborts an active chat when access is revoked", async () => {
  const storage = new Map<string, string>([
    ["auth_token", "test"],
    ["user_info", JSON.stringify({ id: 7, name: "Editor", username: "editor@example.test" })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const previewKey = projectKey("preview", "3");
  const tabsKey = projectKey("tabs", "3");
  localStorage.setItem(previewKey, "http://project-3.localhost:8090/");
  localStorage.setItem(tabsKey, "[]");
  vi.spyOn(api, "getProject").mockResolvedValue({ id: 3, name: "Shared project", createdAt: "2026-12-30" });
  vi.spyOn(api, "getMyRole").mockResolvedValue("EDITOR");
  vi.spyOn(api, "getFiles").mockResolvedValue([]);
  vi.spyOn(api, "getChatHistory").mockResolvedValue([{ id: 1, role: "USER", content: "Saved editor message" }]);
  let deny!: (error: Error) => void;
  vi.spyOn(api, "getPreviewStatus").mockReturnValue(new Promise((_, reject) => { deny = reject; }));
  let downloadSignal: AbortSignal | undefined;
  vi.spyOn(api, "downloadProject").mockImplementation((_id, signal) => {
    downloadSignal = signal;
    return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
  });
  let streamSignal: AbortSignal | undefined;
  vi.spyOn(api, "streamChat").mockImplementation((_id, _prompt, signal) => {
    streamSignal = signal;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  });

  render(<MemoryRouter initialEntries={["/projects/3"]}>
    <Routes><Route path="/projects/:projectId" element={<ProjectView />} /></Routes>
  </MemoryRouter>);

  expect(await screen.findByText("EDITOR")).toBeInTheDocument();
  expect(await screen.findByText("Saved editor message")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Download codebase" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Download codebase" }));
  await waitFor(() => expect(downloadSignal).toBeDefined());
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Test stream" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(streamSignal).toBeDefined());

  await act(async () => deny(new ApiError("Access denied", 403)));

  expect(await screen.findByText("You no longer have access to this project.")).toBeInTheDocument();
  expect(screen.queryByText("EDITOR")).not.toBeInTheDocument();
  expect(screen.queryByText("Saved editor message")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Download codebase" })).not.toBeInTheDocument();
  expect(screen.queryByTitle("Preview")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back to projects" })).toBeEnabled();
  expect(streamSignal?.aborted).toBe(true);
  expect(downloadSignal?.aborted).toBe(true);
  expect(localStorage.getItem(previewKey)).toBeNull();
  expect(localStorage.getItem(tabsKey)).toBeNull();
});
