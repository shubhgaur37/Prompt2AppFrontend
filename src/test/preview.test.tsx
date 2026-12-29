import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PreviewPanel } from "@/components/PreviewPanel";
import { PreviewWelcome } from "@/components/PreviewWelcome";
import { api, projectKey } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { expiredReason: "INACTIVITY", message: "Preview expired due to inactivity." },
  { expiredReason: null, message: "Preview expired." },
])("clears an inactive preview and allows redeployment ($message)", async ({ expiredReason, message }) => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const url = "http://project-3.localhost:8090/";
  localStorage.setItem(projectKey("preview", "3"), url);
  vi.spyOn(api, "getPreviewStatus")
    .mockResolvedValueOnce({ active: false, expiredReason })
    .mockResolvedValue({ active: true, expiredReason: null });
  vi.spyOn(api, "deploy").mockResolvedValue({ previewUrl: url });

  render(<PreviewPanel projectId="3" canDeploy canFix onFix={() => false} />);

  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByTitle("Preview")).not.toBeInTheDocument();
  expect(localStorage.getItem(projectKey("preview", "3"))).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Run Preview" }));
  await waitFor(() => expect(screen.getByTitle("Preview")).toHaveAttribute("src", url));
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

it("rotates welcome messages, pauses, and supports selecting a slide", () => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  render(<PreviewWelcome expiredReason={null} canDeploy />);

  expect(screen.getByRole("heading", { name: "Make your ideas come alive." })).toBeInTheDocument();
  expect(document.querySelector(".preview-welcome__typed")?.textContent).toBe("");
  act(() => vi.advanceTimersByTime(200));
  expect(document.querySelector(".preview-welcome__typed")?.textContent).toBe("Make ");
  act(() => vi.advanceTimersByTime(4800));
  expect(screen.getByRole("heading", { name: "Imagine more. Build boldly." })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Pause slideshow" }));
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByRole("heading", { name: "Imagine more. Build boldly." })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Show message 3" }));
  expect(screen.getByRole("heading", { name: "Every idea deserves a beginning." })).toBeInTheDocument();
});

it("shows live generation stages over an existing preview without unmounting it", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  localStorage.setItem(projectKey("preview", "3"), "http://project-3.localhost:8090/");
  vi.spyOn(api, "getPreviewStatus").mockResolvedValue({ active: true, expiredReason: null });
  const dismiss = vi.fn();
  const props = { projectId: "3", canDeploy: false, canFix: false, onFix: () => false, onDismissFeedback: dismiss };
  const { rerender } = render(<PreviewPanel {...props} previewFeedback={{ stage: "generating" }} />);
  const iframe = screen.getByTitle("Preview");
  expect(screen.getByRole("status")).toHaveTextContent("Generating");

  rerender(<PreviewPanel {...props} previewFeedback={{ stage: "building" }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Building");
  expect(screen.getByTitle("Preview")).toBe(iframe);

  rerender(<PreviewPanel {...props} previewFeedback={{ stage: "repairing" }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Repairing");

  rerender(<PreviewPanel {...props} previewFeedback={{ stage: "failed", message: "Build failed after repair." }} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Build failed after repair.");
  fireEvent.click(screen.getByRole("button", { name: "View current preview" }));
  expect(dismiss).toHaveBeenCalledOnce();
  rerender(<PreviewPanel {...props} previewFeedback={null} />);
  expect(screen.getByTitle("Preview")).toBe(iframe);
});
