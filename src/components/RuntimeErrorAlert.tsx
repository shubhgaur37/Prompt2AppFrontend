import { useRef, useState, useEffect, type PointerEvent } from "react";
import { AlertCircle, X, Wrench, ChevronDown, ChevronRight, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface RuntimeError {
  message: string;
  source?: string;
  lineno?: number;
  colno?: number;
  filename?: string;
  stack?: string;
  occurrences: number;
}

interface RuntimeErrorAlertProps {
  errors: RuntimeError[];
  onDismiss: () => void;
  canFix: boolean;
  onFix: (errors: RuntimeError[]) => void;
}

export function RuntimeErrorAlert({ errors, onDismiss, onFix, canFix }: RuntimeErrorAlertProps) {
  const panel = useRef<HTMLDivElement>(null);
  const dragOffset = useRef<{ x: number; y: number } | null>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const visible = errors.length > 0;

  useEffect(() => {
    if (!visible) {
      dragOffset.current = null;
      setPosition(null);
    }
  }, [visible]);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !panel.current) return;
    const rect = panel.current.getBoundingClientRect();
    dragOffset.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    // Keep receiving drag events when the pointer moves across the preview iframe.
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const box = panel.current;
    const offset = dragOffset.current;
    if (!box?.parentElement || !offset) return;
    const bounds = box.parentElement.getBoundingClientRect();
    const rect = box.getBoundingClientRect();
    // Store a fraction of the available space so the alert stays inside the
    // preview even when the user resizes the editor or expands an error.
    const x = (event.clientX - bounds.left - offset.x) / Math.max(1, bounds.width - rect.width);
    const y = (event.clientY - bounds.top - offset.y) / Math.max(1, bounds.height - rect.height);
    setPosition({ x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) });
  };

  if (!visible) return null;

  return (
    <div
      ref={panel}
      style={position ? {
        left: `${position.x * 100}%`, top: `${position.y * 100}%`, bottom: "auto",
        transform: `translate(${-position.x * 100}%, ${-position.y * 100}%)`,
      } : undefined}
      className={`absolute bottom-4 left-4 z-50 flex flex-col w-[400px] max-w-[calc(100%_-_2rem)] max-h-[min(420px,60%)] bg-[#1e1e20] border border-red-500/20 rounded-xl shadow-2xl overflow-hidden ${position ? "" : "animate-in slide-in-from-bottom-5 fade-in duration-300"}`}
    >
        {/* Drag the title area; dismissal and repair remain ordinary buttons. */}
        <div className="shrink-0 flex items-center justify-between p-4 bg-red-500/10 border-b border-red-500/10">
          <div className="flex flex-1 items-center gap-3 cursor-grab active:cursor-grabbing touch-none select-none"
            title="Drag to move issues box"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={() => { dragOffset.current = null; }}
            onPointerCancel={() => { dragOffset.current = null; }}
            onLostPointerCapture={() => { dragOffset.current = null; }}>
            <GripVertical className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
            <div className="w-8 h-8 rounded-full bg-red-500/20 flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5 text-red-500" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Issues Detected</h3>
              <p className="text-xs text-red-400" aria-live="polite">
                {errors.length} {errors.length === 1 ? "error" : "errors"} found
              </p>
            </div>
          </div>
          <button onClick={onDismiss} aria-label="Dismiss errors" className="text-zinc-400 hover:text-white transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Only the list scrolls, keeping the header and repair button visible. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain divide-y divide-zinc-800/70" tabIndex={0} aria-label="Detected preview errors">
          {errors.map((error) => (
            <details key={JSON.stringify([error.source, error.filename, error.lineno, error.colno, error.message])} className="group p-3">
              <summary className="flex items-start gap-2 text-zinc-300 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <ChevronRight className="w-4 h-4 mt-0.5 text-zinc-500 shrink-0 group-open:hidden" />
                <ChevronDown className="w-4 h-4 mt-0.5 text-zinc-500 shrink-0 hidden group-open:block" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center flex-wrap gap-2 mb-1">
                    <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 border border-red-500/10">
                      {error.source || "Runtime Error"}
                    </span>
                    {error.occurrences > 1 && (
                      <span className="text-xs text-zinc-400">×{error.occurrences}</span>
                    )}
                    {error.filename && (
                      <span className="text-xs text-zinc-500 truncate max-w-full" title={error.filename}>
                        {error.filename.split("/").pop()}{error.lineno ? `:${error.lineno}` : ""}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-mono text-zinc-300 break-words leading-relaxed line-clamp-2 group-open:line-clamp-none">
                    {error.message}
                  </p>
                </div>
              </summary>
              {error.stack && (
                <pre className="mt-3 ml-6 p-3 bg-black/30 rounded-lg border border-zinc-800/50 text-[10px] text-zinc-400 whitespace-pre-wrap break-all font-mono">
                  {error.stack}
                </pre>
              )}
            </details>
          ))}
        </div>

        {/* Footer */}
        <div className="shrink-0 p-3 bg-[#27272a] flex items-center justify-between border-t border-zinc-800">
          <div className="flex items-center gap-3 text-xs text-zinc-500 px-2">
            <button onClick={onDismiss} className="hover:text-zinc-300 transition-colors">
              Dismiss
            </button>
          </div>
          <Button
            size="sm"
            disabled={!canFix}
            onClick={() => onFix(errors)}
            className="bg-blue-600 hover:bg-blue-500 text-white border-none h-8 px-4 text-xs font-medium gap-2 shadow-lg shadow-blue-900/20"
          >
            <Wrench className="w-3.5 h-3.5" />
            Fix issues
          </Button>
        </div>
    </div>
  );
}
