import type {
  AuthResponse,
  ChatMessage,
  FileNode,
  LoginCredentials,
  ProjectMember,
  ProjectResponse,
  ProjectRole,
  SignupRequest,
} from "./types";
import { readSpringStream } from "./chat.ts";

const base = (import.meta.env?.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
export const getAuthToken = () => localStorage.getItem("auth_token");
export const setAuthToken = (token: string) => localStorage.setItem("auth_token", token);
export const removeAuthToken = () => localStorage.removeItem("auth_token");
export const isAuthenticated = () => !!getAuthToken();
export const setUserInfo = (user: AuthResponse["user"]) =>
  localStorage.setItem("user_info", JSON.stringify(user));
export const removeUserInfo = () => localStorage.removeItem("user_info");
export function getUserInfo(): AuthResponse["user"] | null {
  try {
    return JSON.parse(localStorage.getItem("user_info") ?? "null");
  } catch {
    return null;
  }
}

export const projectKey = (key: string, project: string) =>
  `prompt2app:${getUserInfo()?.id}:${project}:${key}`;
export const canEdit = (role?: ProjectRole) => role === "OWNER" || role === "EDITOR";
export const canDelete = (role?: ProjectRole) => role === "OWNER";

// Preserve the HTTP status so callers can distinguish access failures from temporary failures.
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path: string, init: RequestInit = {}) {
  const publicRoute = path === "/auth/login" || path === "/auth/signup";
  const token = publicRoute ? null : getAuthToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await fetch(base + "/api" + path, { ...init, headers });
  if (response.ok) return response;
  if (response.status === 401 && token && token === getAuthToken()) {
    removeAuthToken();
    removeUserInfo();
    window.location.replace("/login");
    throw new Error("Session expired. Please sign in again.");
  }
  const error = await response.json().catch(() => null);
  const fields = error?.errors
    ?.map?.((e: { fieldName: string; error: string }) => e.fieldName + " " + e.error)
    .join(", ");
  throw new ApiError(fields || error?.message || error?.detail || `Request failed (HTTP ${response.status})`, response.status);
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request(path, init)).json();
}

const send = (body: unknown, method = "POST") => ({ method, body: JSON.stringify(body) });

function encodePath(path: string) {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    throw new Error("Invalid project path");
  }
  return parts.map(encodeURIComponent).join("/");
}

export function buildFileTree(paths: string[]): FileNode[] {
  const root: FileNode[] = [];
  const nodes = new Map<string, FileNode>();
  for (const path of paths) {
    let parent = root;
    let current = "";
    const parts = path.split("/");
    for (const [i, name] of parts.entries()) {
      current = current ? current + "/" + name : name;
      let node = nodes.get(current);
      if (!node) {
        node =
          i === parts.length - 1
            ? { name, path: current, type: "file" }
            : { name, path: current, type: "directory", children: [] };
        nodes.set(current, node);
        parent.push(node);
      }
      if (!node.children) break;
      parent = node.children;
    }
  }
  function sort(items: FileNode[]) {
    items.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
    for (const node of items) if (node.children) sort(node.children);
  }
  sort(root);
  return root;
}

export const api = {
  login: (data: LoginCredentials) => json<AuthResponse>("/auth/login", send(data)),
  signup: (data: SignupRequest) => json<AuthResponse>("/auth/signup", send(data)),
  async getProjects(): Promise<ProjectResponse[]> {
    const projects =
      await json<{ id: number; projectName: string; createdAt: string; updatedAt: string }[]>("/projects");
    return projects.map(({ projectName, ...item }) => ({ ...item, name: projectName }));
  },
  createProject: (name: string) => json<ProjectResponse>("/projects", send({ name })),
  getProject: (id: string) => json<ProjectResponse>(`/projects/${id}`),
  updateProject: (id: string, name: string) =>
    json<ProjectResponse>(`/projects/${id}`, send({ name }, "PATCH")),
  deleteProject: (id: string) => request(`/projects/${id}`, { method: "DELETE" }),
  getProjectMembers: (id: string) => json<ProjectMember[]>(`/projects/${id}/members`),
  async getMyRole(id: string) {
    const user = getUserInfo();
    const role = (await api.getProjectMembers(id)).find((m) => m.id === user?.id)?.role;
    if (!role) throw new Error("Could not verify project membership. Please sign in again.");
    return role;
  },
  inviteMember: (id: string, username: string, role: ProjectRole) =>
    json<ProjectMember>(`/projects/${id}/members`, send({ username, role })),
  updateMemberRole: (id: string, memberId: number, role: ProjectRole) =>
    json<ProjectMember>(`/projects/${id}/members/${memberId}`, send({ role }, "PATCH")),
  removeMember: (id: string, memberId: number) =>
    request(`/projects/${id}/members/${memberId}`, { method: "DELETE" }),
  async getFiles(id: string) {
    const files = await json<{ path: string }[]>(`/projects/${id}/files`);
    return files.map((file) => file.path.replace(/^\/+/, ""));
  },
  async getFileContent(id: string, path: string, signal?: AbortSignal) {
    const file = await json<{ content: string }>(`/projects/${id}/files/${encodePath(path)}`, { signal });
    return file.content;
  },
  async downloadProject(id: string, signal?: AbortSignal) {
    const response = await request(`/projects/${id}/download`, { signal });
    if (!response.headers.get("content-type")?.includes("application/zip")) {
      throw new Error("Expected a ZIP archive from the server.");
    }
    return response.blob();
  },
  deploy: (id: string, signal?: AbortSignal) => json<{ previewUrl: string }>(`/projects/${id}/deploy`, { method: "POST", signal }),
  getPreviewStatus: (id: string, signal?: AbortSignal) =>
    json<{ active: boolean; expiredReason: string | null; previewUrl: string | null }>(`/projects/${id}/preview/status`, { signal }),
  getChatHistory: (id: string, signal?: AbortSignal) =>
    json<ChatMessage[]>(`/projects/${id}/chat`, { signal }),
  async streamChat(id: string, message: string, signal: AbortSignal, onText: (chunk: string) => void) {
    const response = await request("/chat/stream", {
      ...send({ projectId: Number(id), message }),
      headers: { Accept: "text/event-stream" },
      signal,
    });
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      throw new Error("Expected a chat stream. Check the API proxy.");
    }
    await readSpringStream(response.body, onText);
  },
};
