export interface LoginCredentials {
  username: string;
  password: string;
}

export interface SignupRequest extends LoginCredentials {
  name: string;
}

export interface AuthResponse {
  token: string;
  user: { id: number; username: string; name: string };
}

export interface FileNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileNode[];
}

export type PreviewStage = "thinking" | "generating" | "saving" | "building" | "repairing" | "refreshing" | "ready" | "failed" | "stopped";

export interface PreviewFeedback {
  stage: PreviewStage;
  message?: string;
}

export const ChatEventType = {
  THOUGHT: "THOUGHT",
  MESSAGE: "MESSAGE",
  FILE_EDIT: "FILE_EDIT",
  TOOL_LOG: "TOOL_LOG",
  BUILD_ERROR: "BUILD_ERROR",
  RUNTIME_ERROR: "RUNTIME_ERROR",
  REPAIR: "REPAIR",
} as const;

export interface ChatEvent {
  id?: number;
  type: keyof typeof ChatEventType;
  content: string;
  metadata?: string | null;
  filePath?: string | null;
  sequenceOrder?: number;
}

export interface ChatMessage {
  id: number;
  role: "USER" | "ASSISTANT";
  content: string;
  chatEvents?: ChatEvent[] | null;
  createdAt?: string;
}

export type ProjectRole = "OWNER" | "EDITOR" | "VIEWER";

export interface ProjectResponse {
  id: number;
  name: string;
  createdAt: string;
  updatedAt?: string;
  role?: ProjectRole;
}

export interface ProjectMember {
  id: number;
  username: string;
  name?: string;
  role: ProjectRole;
  invitedAt?: string;
}
