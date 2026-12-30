import { useEffect, useState } from "react";
import { BrainCircuit, CheckCircle2, CircleAlert, Code2, Hammer, Pause, Play, RefreshCw, Save, Wrench, type LucideIcon } from "lucide-react";
import type { PreviewFeedback, PreviewStage } from "@/lib/types";
import "./preview-welcome.css";

type Message = { title: string; caption: string };

const welcomeMessages: Message[] = [
  { title: "Make your ideas\ncome alive.", caption: "Describe the app you imagine in the chat and watch it take shape here." },
  { title: "Imagine more.\nBuild boldly.", caption: "Try something new, then make it yours one conversation at a time." },
  { title: "Every idea deserves\na beginning.", caption: "Your interactive preview will appear here when it’s ready." },
];

const stageStories: Record<PreviewStage, { label: string; icon: LucideIcon; messages: Message[] }> = {
  thinking: {
    label: "Thinking", icon: BrainCircuit,
    messages: [
      { title: "A little spark\nof inspiration…", caption: "Understanding your idea and preparing the project context." },
      { title: "Finding the\nright approach.", caption: "Planning how to bring your application together." },
    ],
  },
  generating: {
    label: "Generating", icon: Code2,
    messages: [
      { title: "Turning ideas\ninto code.", caption: "The AI is writing your application, one piece at a time." },
      { title: "Your creation\nis taking shape.", caption: "Building the components and connecting the interactions." },
      { title: "Making the\ndetails count.", caption: "Your generated files will be saved when this step finishes." },
    ],
  },
  saving: {
    label: "Saving", icon: Save,
    messages: [
      { title: "Keeping every\nchange.", caption: "Saving your generated files and chat history." },
    ],
  },
  building: {
    label: "Building", icon: Hammer,
    messages: [
      { title: "Putting it all\ntogether.", caption: "Preparing the preview environment and running build checks." },
      { title: "Almost time\nto see it.", caption: "Verifying that your application can run before opening the preview." },
    ],
  },
  repairing: {
    label: "Repairing", icon: Wrench,
    messages: [
      { title: "Working through\na little snag.", caption: "The AI is using the build diagnostics to correct the generated code." },
      { title: "Refining your\ncreation.", caption: "The corrected application will be checked again." },
    ],
  },
  refreshing: {
    label: "Finishing", icon: RefreshCw,
    messages: [{ title: "Finishing\nthe details.", caption: "Confirming the saved changes and refreshing your chat." }],
  },
  ready: {
    label: "Ready", icon: CheckCircle2,
    messages: [{ title: "Look what\nyou created.", caption: "Your preview is ready to explore." }],
  },
  failed: {
    label: "Needs attention", icon: CircleAlert,
    messages: [{ title: "A little more\nwork needed.", caption: "Review the issue in the chat or retry the preview when you’re ready." }],
  },
  stopped: {
    label: "Stopped", icon: Pause,
    messages: [{ title: "Taking\na pause.", caption: "Generation has stopped. You can start again whenever you’re ready." }],
  },
};

interface PreviewWelcomeProps {
  expiredReason: string | null;
  canDeploy: boolean;
  feedback?: PreviewFeedback | null;
  onDismiss?: () => void;
}

interface Playback {
  index: number;
  visible: number;
  holdTicks: number;
}

const TICK_MS = 40;
const HOLD_TICKS = 65;

// Type, hold, erase, and advance to the next related message.
function MessageStory({ messages, animate }: { messages: Message[]; animate: boolean }) {
  const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [playback, setPlayback] = useState<Playback>(() => ({ index: 0, visible: paused || !animate ? messages[0].title.length : 0, holdTicks: 0 }));
  const message = messages[playback.index];

  useEffect(() => {
    if (paused || !animate) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setPlayback((previous) => {
        const length = messages[previous.index].title.length;
        if (previous.holdTicks === 0 && previous.visible < length) {
          return { ...previous, visible: previous.visible + 1 };
        }
        if (messages.length === 1) return previous;
        if (previous.holdTicks < HOLD_TICKS) return { ...previous, holdTicks: previous.holdTicks + 1 };
        if (previous.visible > 0) return { ...previous, visible: Math.max(0, previous.visible - 2) };
        return { index: (previous.index + 1) % messages.length, visible: 0, holdTicks: 0 };
      });
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [animate, messages, paused]);

  function selectMessage(index: number) {
    setPlayback({ index, visible: paused ? messages[index].title.length : 0, holdTicks: 0 });
  }

  return (
    <>
      <div key={playback.index} className="preview-welcome__message">
        <h2 className="preview-welcome__title" aria-label={message.title.replace(/\n/g, " ")}>
          <span className="preview-welcome__title-space" aria-hidden="true">{message.title}</span>
          <span className="preview-welcome__typed" aria-hidden="true">
            {message.title.slice(0, playback.visible)}
            {animate && !paused && <span className="preview-welcome__caret" />}
          </span>
        </h2>
        <p className="preview-welcome__caption">{message.caption}</p>
      </div>
      {animate && messages.length > 1 && (
        <div className="preview-welcome__controls">
          <div className="preview-welcome__dots" aria-label="Choose a message">
            {messages.map((item, slideIndex) => (
              <button key={item.title} type="button" className="preview-welcome__dot"
                aria-label={`Show message ${slideIndex + 1}`}
                aria-current={slideIndex === playback.index ? "true" : undefined}
                onClick={() => selectMessage(slideIndex)}>
                <span />
              </button>
            ))}
          </div>
          <button type="button" className="preview-welcome__pause"
            aria-label={paused ? "Play slideshow" : "Pause slideshow"}
            onClick={() => setPaused((previous) => !previous)}>
            {paused ? <Play size={14} fill="currentColor" /> : <Pause size={14} fill="currentColor" />}
          </button>
        </div>
      )}
    </>
  );
}

export function PreviewWelcome({ expiredReason, canDeploy, feedback, onDismiss }: PreviewWelcomeProps) {
  const story = feedback ? stageStories[feedback.stage] : null;
  const StageIcon = story?.icon;
  const terminal = feedback?.stage === "failed" || feedback?.stage === "stopped" || feedback?.stage === "ready";
  const detail = feedback?.message?.trim().split(/\r?\n/)[0].slice(0, 280);

  return (
    <section className="preview-welcome" aria-label={story ? "Preview generation status" : "Preview welcome"} data-stage={feedback?.stage}>
      <div className="preview-welcome__pattern" aria-hidden="true" />
      <div className="preview-welcome__content">
        {feedback && story && StageIcon ? (
          <>
            <div className="preview-welcome__status" role="status" key={`icon-${feedback.stage}`}>
              <div className="preview-welcome__stage-icon" aria-hidden="true">
                <StageIcon size={32} strokeWidth={1.7} />
                {feedback.stage === "generating" && (
                  <span className="preview-welcome__code-lines"><span /><span /><span /></span>
                )}
              </div>
              <span>{story.label}</span>
            </div>
            <MessageStory key={`story-${feedback.stage}`} messages={story.messages} animate={!terminal} />
            {detail && <p className="preview-welcome__detail" role="alert">{detail}</p>}
            {onDismiss && terminal && feedback.stage !== "ready" && (
              <button type="button" className="preview-welcome__dismiss" onClick={onDismiss}>View current preview</button>
            )}
          </>
        ) : expiredReason ? (
          <div className="preview-welcome__message">
            <h2 className="preview-welcome__title">{expiredReason === "ACCESS_UNAVAILABLE" ? "Access unavailable." : "Pick up where you left off."}</h2>
            <p className="preview-welcome__caption" role="status">
              {expiredReason === "INACTIVITY" ? "Preview expired due to inactivity."
                : expiredReason === "ACCESS_UNAVAILABLE" ? "You no longer have access to this project."
                : expiredReason === "ROUTE_EXPIRED" ? "Preview expired." : "Preview is no longer available."}
            </p>
            {canDeploy && expiredReason !== "ACCESS_UNAVAILABLE" && <p className="preview-welcome__hint">Click Run Preview to start it again.</p>}
          </div>
        ) : (
          <MessageStory messages={welcomeMessages} animate />
        )}
      </div>
    </section>
  );
}
