import { memo, useState, useRef, useEffect } from "react";
import { Send, Loader2, Bot, Copy, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { format } from "date-fns";
import { ChatEventRenderer } from "./ChatEventRenderer";
import type { DisplayMessage } from "@/lib/chat";
import type { useProjectChat } from "@/hooks/use-project-chat";
import { useToast } from "@/hooks/use-toast";

interface ChatPanelProps {
  chat: ReturnType<typeof useProjectChat>;
  readOnly: boolean;
}

export function ChatPanel({ chat, readOnly }: ChatPanelProps) {
  const { messages, phase, send, error, retry, stop } = chat;
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const streaming = phase === "streaming";
  const working = streaming || phase === "saving" || phase === "building" || phase === "repairing";
  const statusText = { streaming: "Generating…", saving: "Saving files…", building: "Building preview…",
    repairing: "Repairing build…", refreshing: "Refreshing chat history…" };
  const locked = phase !== "idle" || readOnly;

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages, error]);

  function submit() {
    if (locked || !send(input)) return;
    setInput("");
    if (textarea.current) textarea.current.style.height = "auto";
  }

  return (
    <div className="flex flex-col h-full bg-background">
      <div className="flex-1 overflow-y-auto" role="log" aria-label="Project chat">
        {phase === "loading" ? (
          <div className="grid h-full place-items-center">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : messages.length === 0 && !error ? (
          <div className="flex flex-col items-center justify-center h-full text-center p-8 gap-2">
            <Bot className="w-7 h-7 text-primary" />
            <h3 className="font-medium">{readOnly ? "No messages" : "Start a conversation"}</h3>
            {!readOnly && (
              <p className="text-sm text-muted-foreground">Describe what you want to build or modify.</p>
            )}
          </div>
        ) : (
          messages.map((message) => <MessageItem key={message.id} message={message} />)
        )}
        {error && (
          <div role="alert" className="p-4 text-sm text-red-400">
            {error}
            {phase === "error" && (
              <Button variant="outline" size="sm" onClick={retry}>
                Retry
              </Button>
            )}
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="shrink-0 p-3 border-t border-border/50 bg-card">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="relative"
        >
          <Textarea
            ref={textarea}
            value={input}
            aria-label="Message"
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = Math.min(e.target.scrollHeight, 200) + "px";
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={readOnly ? "View-only access" : "Describe what you want to build..."}
            className="min-h-[48px] max-h-[200px] pr-12 resize-none bg-muted/30 border-border/30 rounded-xl text-sm"
            disabled={locked}
            rows={1}
          />
          {working ? (
            <Button
              key="stop"
              type="button"
              size="icon"
              onClick={stop}
              disabled={!streaming}
              title="Stop generation"
              aria-label="Stop generation"
              className="absolute right-2 bottom-2 h-8 w-8 rounded-lg"
            >
              <Square className="w-4 h-4 fill-current" />
            </Button>
          ) : (
            <Button
              key="send"
              type="submit"
              size="icon"
              aria-label="Send message"
              disabled={locked || !input.trim()}
              className="absolute right-2 bottom-2 h-8 w-8 rounded-lg"
            >
              <Send className="w-4 h-4" />
            </Button>
          )}
        </form>
        {(working || phase === "refreshing") && (
          <div role="status" className="flex gap-2 items-center text-xs text-muted-foreground mt-2">
            <Loader2 className="w-3 h-3 animate-spin" />
            {statusText[phase as keyof typeof statusText]}
          </div>
        )}
        {!readOnly && phase === "idle" && !chat.canDeploy && (
          <p className="mt-2 text-xs text-muted-foreground">Run Preview is available after a successful generation.</p>
        )}
      </div>
    </div>
  );
}

const MessageItem = memo(function MessageItem({ message }: { message: DisplayMessage }) {
  const { toast } = useToast();
  if (message.role === "user")
    return (
      <div className="p-5 flex flex-col items-end gap-2 bg-muted/10">
        <p className="bg-primary/10 text-sm whitespace-pre-wrap break-words py-2.5 px-4 rounded-2xl max-w-[85%]">
          {message.content}
        </p>
        {message.createdAt && (
          <span className="text-xs text-muted-foreground">
            {format(new Date(message.createdAt), "HH:mm")}
          </span>
        )}
      </div>
    );

  const events = message.events ?? [];
  const text = events
    .filter((e) => e.type === "MESSAGE")
    .map((e) => e.content)
    .join("\n\n");
  return (
    <div className="flex flex-col gap-3 p-5 border-b border-border/10">
      {message.status === "streaming" && events.length === 0 && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" />
          Preparing response…
        </div>
      )}
      {events.map((event, i) => (
        <ChatEventRenderer
          key={event.id ?? i}
          event={event}
          isLoading={message.status === "streaming" && i === events.length - 1}
        />
      ))}
      {!events.length && !message.status && (
        <p className="whitespace-pre-wrap">{message.content || "No response text available."}</p>
      )}
      {message.status === "stopped" && (
        <p role="status" className="text-sm text-muted-foreground">
          Stopped. This partial reply may not be saved.
        </p>
      )}
      {message.status === "failed" && <p className="text-sm text-red-400">Generation failed.</p>}
      {message.status === "unconfirmed" && (
        <p role="alert" className="text-sm text-amber-400">
          Save could not be confirmed. Check the project before retrying.
        </p>
      )}
      {text && message.status !== "streaming" && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy reply"
          className="h-8 w-8 text-muted-foreground"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast({ title: "Reply copied" });
            } catch {
              toast({ title: "Unable to copy reply", variant: "destructive" });
            }
          }}
        >
          <Copy className="w-3.5 h-3.5" />
        </Button>
      )}
    </div>
  );
});
