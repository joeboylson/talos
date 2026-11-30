import { CircleAlertIcon, CircleStopIcon } from "lucide-react";
import type { SessionEntry } from "talos-shared";
import { Conversation } from "@/components/conversation";
import { DecisionCard } from "@/components/decision-card";
import { IconButton } from "@/components/icon-button";
import { PermissionCard } from "@/components/permission-card";
import { MessageComposer } from "@/components/message-composer";
import { WaitingPromptBubble } from "@/components/session-entry";
import { SessionStateBadge } from "@/components/session-state-badge";
import { Marker } from "@/components/ui/marker";
import { MessageScrollerProvider, useMessageScroller } from "@/components/ui/message-scroller";
import { Spinner } from "@/components/ui/spinner";
import type { PreparedImage } from "@/images";
import type { ReturnedMessage } from "@/page-state";
import { othersWaiting, type SessionRow, type WaitingPrompt } from "@/session-rows";

// isLoading: the machine list hasn't arrived yet, so a missing row isn't
// "no such session" yet. draftKey: which session's unsent message to keep.
type SessionViewProps = {
  sessionRow: SessionRow | null;
  isLoading: boolean;
  draftKey: string;
  entries: SessionEntry[];
  waitingPrompts: WaitingPrompt[];
  onSend: (text: string, images: PreparedImage[]) => boolean;
  onAnswer: (outputId: string, choice: number) => void;
  onInterrupt: () => void;
  onAnswerPermission: (toolUseId: string, isAllowed: boolean) => void;
  returned?: ReturnedMessage;
  onReturnedTaken: () => void;
  // What the person tried here and couldn't do (a closed question, a refused send).
  notice: string | null;
};

// One session's conversation as it happens: messages, Claude's text, and each
// tool Claude runs, then a box to send it a message.
export const SessionView = (props: SessionViewProps) => {
  const { sessionRow, isLoading, draftKey } = props;
  if (isLoading) return null;
  if (!sessionRow) return <p className="px-4 text-center text-sm text-muted-foreground lg:px-6">No such session</p>;
  // Each session's own, so opening another starts at its latest message.
  return (
    <MessageScrollerProvider key={draftKey} autoScroll>
      <SessionChat {...props} sessionRow={sessionRow} />
    </MessageScrollerProvider>
  );
};

const SessionChat = (props: SessionViewProps & { sessionRow: SessionRow }) => {
  const { sessionRow, draftKey, entries, waitingPrompts, onSend, onAnswer, onInterrupt, onAnswerPermission, returned, onReturnedTaken, notice } = props;
  const { scrollToEnd } = useMessageScroller();

  // Offline, the conversation stays, but nothing can reach the session.
  const isOnline = sessionRow.isMachineConnected;
  const isWorking = isOnline && sessionRow.state === "working";
  // A running turn can be interrupted, a permission prompt's included.
  const canInterrupt = isWorking || (isOnline && sessionRow.isPromptShowing);
  const fromOtherPages = othersWaiting(sessionRow.waitingMessages ?? [], waitingPrompts);
  // Shown once the turn is over, so a click never lands mid-turn. While it's
  // shown, its question isn't shown again in the conversation.
  // Not while Claude asks permission: a click then would only wait.
  const openDecision = isOnline && sessionRow.state === "needs-you" && !sessionRow.isPromptShowing ? sessionRow.decision : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 lg:px-6">
      <div className="flex items-center justify-end gap-2">
        {/* Whole, so it's clear which session a request is being allowed for. */}
        <bdi className="mr-auto min-w-0 font-mono text-xs break-all text-muted-foreground">{sessionRow.path}</bdi>
        {canInterrupt && <IconButton label="Interrupt" icon={<CircleStopIcon />} size="icon" className="size-7" onClick={onInterrupt} />}
        <SessionStateBadge state={sessionRow.state} isMachineConnected={isOnline} link={sessionRow.link} isSelfStarted={sessionRow.isSelfStarted} />
      </div>
      <Conversation entries={entries.filter((entry) => entry.entryId !== openDecision?.id)}>
        {fromOtherPages.map((text, index) => (
          <WaitingPromptBubble key={`other:${index}:${text}`} waitingPrompt={{ text, imagePreviewUrls: [] }} />
        ))}
        {waitingPrompts.map((waitingPrompt, index) => (
          <WaitingPromptBubble key={`${index}:${waitingPrompt.text}`} waitingPrompt={waitingPrompt} />
        ))}
        {isWorking && (
          <Marker>
            <Spinner aria-label="Working" />
          </Marker>
        )}
      </Conversation>
      {/* Outside the conversation, so what waits on the person shows wherever they've scrolled. */}
      <div className="mx-auto flex max-h-[40svh] w-full max-w-3xl shrink-0 flex-col gap-2 overflow-y-auto empty:hidden">
        {isOnline && sessionRow.permissionAsks?.map((ask) => (
          <PermissionCard key={ask.id} ask={ask} onAnswer={(isAllowed) => onAnswerPermission(ask.id, isAllowed)} />
        ))}
        {isOnline && sessionRow.isPromptShowing && !sessionRow.permissionAsks && (
          <Marker>
            <CircleAlertIcon aria-hidden />
            Not responding
          </Marker>
        )}
        {openDecision && <DecisionCard key={openDecision.id} decision={openDecision} onChoose={(choice) => onAnswer(openDecision.id, choice)} />}
        {notice && <p className="text-sm text-destructive">{notice}</p>}
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0">
        <MessageComposer
          draftKey={draftKey}
          canSend={isOnline}
          onSend={(text, images) => {
            const isSent = onSend(text, images);
            if (isSent) scrollToEnd({ behavior: "auto" });
            return isSent;
          }}
          returned={returned}
          onReturnedTaken={onReturnedTaken}
        />
      </div>
    </div>
  );
};
