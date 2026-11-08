import type { ChatEvent, ChatMessage } from "./types";

export interface DisplayMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: string;
  events?: ChatEvent[];
  status?: "streaming" | "stopped" | "failed" | "unconfirmed";
}

export function formatHistory(history: ChatMessage[]): DisplayMessage[] {
  return history.map((message) => ({
    id: String(message.id),
    role: message.role === "USER" ? "user" : "assistant",
    content:
      message.role === "ASSISTANT" && message.content === "--ASSISTANT MESSAGE--"
        ? ""
        : (message.content ?? ""),
    createdAt: message.createdAt,
    events: [...(message.chatEvents ?? [])].sort((a, b) => (a.sequenceOrder ?? 0) - (b.sequenceOrder ?? 0)),
  }));
}

// Only a new persisted pair can confirm a send. A stale response, even for the
// same prompt, must never replace the optimistic turn.
export function savedTurn(history: ChatMessage[], known: Set<number>, prompt: string) {
  const index = history.findIndex(
    (message, i) =>
      message.role === "USER" &&
      !known.has(message.id) &&
      message.content === prompt &&
      history[i + 1]?.role === "ASSISTANT" &&
      !known.has(history[i + 1].id),
  );
  return index < 0 ? undefined : history.slice(index, index + 2);
}

// Spring MVC writes "data:" immediately followed by the original string.
// Even a single space after the colon can be an entire model token.
export async function readSpringStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  function line(value: string) {
    if (value.startsWith("data:")) data.push(value.slice(5));
    else if (value === "data") data.push("");
    else if (!value && data.length) {
      onText(data.join("\n"));
      data = [];
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop()!;
      for (const part of lines) line(part);
      if (done) break;
    }
    if (buffer) line(buffer);
    line("");
  } finally {
    reader.releaseLock();
  }
}

// Backend lifecycle tags arrive as complete SSE chunks. They are separate from the LLM's file/message tags.
function decodePlatformText(text: string) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function readPlatformEvent(chunk: string) {
  const match = chunk.match(/^<(status|preview|build-failed)>([\s\S]*?)<\/\1>$/);
  return match ? { type: match[1], content: decodePlatformText(match[2]) } : undefined;
}

export function parseEvents(text: string): ChatEvent[] {
  const events: ChatEvent[] = [];
  const tags = /<(message|tool|file|error|repair|status|preview|build-failed)(?=[\s>])([^>]*?)>([\s\S]*?)(<\/\1>|$)/g;
  for (const [, tag, attributes, body, end] of text.matchAll(tags)) {
    const attr = attributes.match(/(?:path|args|phase|filename)="([^"]+)"/)?.[1];
    if (tag === "file") {
      if (!attr) continue;
      // Strip protocol newlines only, keeping indentation and trailing spaces.
      const content = body.replace(/^\r?\n/, "");
      events.push({
        type: "FILE_EDIT",
        filePath: attr.replace(/^\/+/, ""),
        content: end ? content.replace(/\r?\n$/, "") : content,
      });
    } else if (tag === "error" || tag === "repair") {
      if (end) events.push({ type: tag === "error" ? "BUILD_ERROR" : "REPAIR", filePath: tag === "error" ? attr : undefined, content: decodePlatformText(body) });
    } else if (tag === "message" || tag === "tool") {
      events.push({ type: tag === "tool" ? "TOOL_LOG" : "MESSAGE", metadata: attr, content: body.trim() });
    }
  }
  return events;
}

export function generatedFiles(events: ChatEvent[]) {
  const files = new Map<string, string>();
  for (const event of events) {
    if (event.type === "FILE_EDIT" && event.filePath) {
      files.set(event.filePath.replace(/^\/+/, ""), event.content);
    }
  }
  return files;
}
