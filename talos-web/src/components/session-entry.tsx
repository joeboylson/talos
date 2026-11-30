import { BracesIcon, CircleCheckIcon, CircleXIcon, EyeOffIcon, ImageIcon, LoaderCircleIcon, MessageCircleQuestionIcon } from "lucide-react";
import { Component, type ReactNode } from "react";
import { readSessionDecision, type SessionEntry, type ToolOutcome } from "talos-shared";
import { MarkdownText } from "@/components/markdown-text";
import { Attachment, AttachmentGroup, AttachmentMedia } from "@/components/ui/attachment";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import type { WaitingPrompt } from "@/session-rows";

const TOOL_OUTCOME_ICONS: Record<ToolOutcome, { icon: typeof LoaderCircleIcon; label: string; className: string }> = {
  running: { icon: LoaderCircleIcon, label: "Running", className: "animate-spin text-muted-foreground" },
  done: { icon: CircleCheckIcon, label: "Done", className: "text-muted-foreground" },
  failed: { icon: CircleXIcon, label: "Failed", className: "text-destructive" },
};

const SentImages = ({ previewUrls }: { previewUrls: string[] }) =>
  previewUrls.length > 0 && (
    <AttachmentGroup className="max-w-full">
      {previewUrls.map((previewUrl) => (
        <Attachment key={previewUrl} orientation="vertical">
          <AttachmentMedia variant="image">
            <img src={previewUrl} alt="" />
          </AttachmentMedia>
        </Attachment>
      ))}
    </AttachmentGroup>
  );

// A message someone sent. Images show as previews while it's waiting, and as
// one icon each once Claude Code has saved it (the page doesn't keep them).
export const PromptBubble = ({
  text,
  imageCount = 0,
  imagePreviewUrls = [],
  isWaiting = false,
}: {
  text: string;
  imageCount?: number;
  imagePreviewUrls?: string[];
  isWaiting?: boolean;
}) => (
  <Message align="end">
    <MessageContent>
      <SentImages previewUrls={imagePreviewUrls} />
      {(text || (imagePreviewUrls.length === 0 && imageCount > 0)) && (
        <Bubble variant="muted" align="end">
          <BubbleContent>
            {imagePreviewUrls.length === 0 && imageCount > 0 && (
              <div className="flex gap-1 text-muted-foreground" role="img" aria-label={`${imageCount} image(s)`}>
                {Array.from({ length: imageCount }, (_, index) => (
                  <ImageIcon key={index} className="size-4" />
                ))}
              </div>
            )}
            {text && <p className="whitespace-pre-wrap">{text}</p>}
          </BubbleContent>
        </Bubble>
      )}
      {isWaiting && (
        <MessageFooter>
          <Spinner className="size-3" aria-label="Sending" />
        </MessageFooter>
      )}
    </MessageContent>
  </Message>
);

export const WaitingPromptBubble = ({ waitingPrompt }: { waitingPrompt: WaitingPrompt }) => (
  <PromptBubble text={waitingPrompt.text} imagePreviewUrls={waitingPrompt.imagePreviewUrls} isWaiting />
);

const ToolRow = ({ entry }: { entry: Extract<SessionEntry, { kind: "tool" }> }) => {
  const outcome = TOOL_OUTCOME_ICONS[entry.outcome];
  const OutcomeIcon = outcome.icon;
  return (
    <Marker className="text-xs">
      <OutcomeIcon className={`size-3.5 shrink-0 ${outcome.className}`} role="img" aria-label={outcome.label} />
      <MarkerContent className="flex gap-2">
        <span className="shrink-0 font-medium text-foreground">{entry.toolName}</span>
        <span className="truncate font-mono">{entry.summary}</span>
      </MarkerContent>
    </Marker>
  );
};

// Something was here, but it failed its check, so only its kind is shown.
const DroppedRow = ({ entry }: { entry: Extract<SessionEntry, { kind: "dropped" }> }) => (
  <Marker className="text-xs" title={entry.reason}>
    <EyeOffIcon className="size-3.5 shrink-0" role="img" aria-label="Not shown" />
    <MarkerContent className="font-mono">{entry.droppedKind}</MarkerContent>
  </Marker>
);

type OutputEntry = Extract<SessionEntry, { kind: "output" }>;

// A decision the session asked earlier: its question, and the choices it offered.
const DecisionRow = ({ question, choices }: { question: string; choices: string[] }) => (
  <Message>
    <MessageContent>
      <Bubble variant="outline">
        <BubbleContent className="flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <MessageCircleQuestionIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" role="img" aria-label="Decision" />
            <p className="min-w-0 break-words">{question}</p>
          </div>
          <div className="flex flex-wrap gap-1.5 pl-6">
            {choices.map((choice, index) => (
              <Badge key={`${index}:${choice}`} variant="outline" className="whitespace-normal text-muted-foreground">
                {choice}
              </Badge>
            ))}
          </div>
        </BubbleContent>
      </Bubble>
    </MessageContent>
  </Message>
);

// A kind this page doesn't know, drawn as plain data.
const PlainOutputRow = ({ entry }: { entry: OutputEntry }) => (
  <div className="flex max-w-[85%] items-start gap-2 text-xs text-muted-foreground">
    <BracesIcon className="mt-0.5 size-3.5 shrink-0" aria-label={entry.outputKind} />
    <pre className="min-w-0 overflow-x-auto font-mono whitespace-pre-wrap break-words">{JSON.stringify(entry.fields, null, 2)}</pre>
  </div>
);

const OutputRow = ({ entry }: { entry: OutputEntry }) => {
  const decision = entry.outputKind === "decision" ? readSessionDecision({ ...entry.fields, id: entry.entryId, atMs: 0 }) : null;
  return decision ? <DecisionRow question={decision.question} choices={decision.choices} /> : <PlainOutputRow entry={entry} />;
};

// One entry that fails to draw shows as not shown, instead of blanking the conversation.
export class EntryBoundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  state = { hasFailed: false };
  static getDerivedStateFromError = () => ({ hasFailed: true });
  render = () =>
    this.state.hasFailed ? (
      <EyeOffIcon className="size-3.5 text-muted-foreground" aria-label="Not shown" />
    ) : (
      this.props.children
    );
}

export const SessionEntryView = ({ entry }: { entry: SessionEntry }) => {
  if (entry.kind === "prompt") return <PromptBubble text={entry.text} imageCount={entry.imageCount} />;
  if (entry.kind === "tool") return <ToolRow entry={entry} />;
  if (entry.kind === "dropped") return <DroppedRow entry={entry} />;
  if (entry.kind === "output") return <OutputRow entry={entry} />;
  return (
    <Message>
      <MessageContent>
        <Bubble variant="ghost">
          <BubbleContent>
            <MarkdownText text={entry.text} />
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
};
