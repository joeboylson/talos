import { CircleAlertIcon, CircleStopIcon, PencilIcon, RepeatIcon, SquareIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import {
  isProgressOld,
  matchWaiting,
  PROGRESS_KIND_NAME,
  toSessionName,
  type HandoffSettings,
  type LoopChange,
  type QuestionAnswer,
  type SessionEntry,
} from "talos-shared";
import { AccountTag } from "@/components/account-usage";
import { ActionMenu } from "@/components/action-menu";
import { Loading } from "@/components/blocks";
import { ImageSourceContext, type ImageSource } from "@/components/chat-image";
import { ChatSizePopover, useChatSize } from "@/components/chat-size-popover";
import { Conversation } from "@/components/conversation";
import { DecisionCard } from "@/components/decision-card";
import { HandoffPopover } from "@/components/handoff-popover";
import { IconButton } from "@/components/icon-button";
import { LoopDialog } from "@/components/loop-dialog";
import { PermissionCard } from "@/components/permission-card";
import { ProgressStrip } from "@/components/progress-report";
import { QuestionsCard } from "@/components/questions-card";
import { RenameDialog } from "@/components/rename-dialog";
import { StopSessionDialog } from "@/components/stop-session-dialog";
import { MessageComposer } from "@/components/message-composer";
import { WaitingPromptBubble } from "@/components/session-entry";
import { ReplyLength } from "@/components/reply-length";
import { EmptyPage, PageBody } from "@/components/row-list";
import { SessionStateBadge } from "@/components/session-state-badge";
import { Marker } from "@/components/ui/marker";
import {
  MessageScrollerProvider,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { useIsMobile } from "@/hooks/use-mobile";
import type { LoadImage } from "@/image-loader";
import type { PreparedImage } from "@/images";
import type { ReturnedMessage } from "@/page-state";
import { isProgressVisible, useProgressShown } from "@/progress-shown";
import { sessionKey, type SessionRow, type WaitingPrompt } from "@/session-rows";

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
  onSendNow: (messageId: string) => void;
  onHandOff: () => void;
  onChangeHandoff: (settings: HandoffSettings) => void;
  onSaveLoop: (change: LoopChange) => void;
  onStopLoop: () => void;
  onAnswerPermission: (toolUseId: string, isAllowed: boolean) => void;
  onAnswerQuestions: (toolUseId: string, answers: QuestionAnswer[]) => void;
  onSetReplyLevel: (level: number) => void;
  // Returns false if the rename wasn't sent.
  onRename: (name: string) => boolean;
  onStop: () => void;
  onLoadImage: LoadImage;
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
  if (!sessionRow) {
    return (
      <PageBody>
        <EmptyPage>No such session</EmptyPage>
      </PageBody>
    );
  }
  // Each session's own, so opening another starts at its latest message.
  return (
    <MessageScrollerProvider key={draftKey} autoScroll>
      <SessionChat {...props} sessionRow={sessionRow} />
    </MessageScrollerProvider>
  );
};

const SessionChat = (props: SessionViewProps & { sessionRow: SessionRow }) => {
  const {
    sessionRow,
    draftKey,
    entries,
    waitingPrompts,
    onSend,
    onAnswer,
    onInterrupt,
    onSendNow,
    onHandOff,
    onChangeHandoff,
    onSaveLoop,
    onStopLoop,
    onAnswerPermission,
    onAnswerQuestions,
    onSetReplyLevel,
    onRename,
    onStop,
    onLoadImage,
    returned,
    onReturnedTaken,
    notice,
  } = props;
  const { scrollToEnd } = useMessageScroller();

  // Offline, the conversation stays, but nothing can reach the session.
  const isOnline = sessionRow.isMachineConnected;
  const { machineId, sessionId } = sessionRow;
  const imageSource = useMemo<ImageSource | null>(
    () =>
      isOnline
        ? (imageId, signal) =>
            onLoadImage({ machineId, sessionId }, imageId, signal)
        : null,
    [isOnline, machineId, sessionId, onLoadImage],
  );
  const isWorking = isOnline && sessionRow.state === "working";
  const isHandingOff = sessionRow.handoff === "writing" || sessionRow.handoff === "clearing";
  // A running turn can be interrupted, a permission prompt's included.
  const canInterrupt = isWorking || (isOnline && sessionRow.isPromptShowing);
  const { ownIds, others } = matchWaiting(
    sessionRow.waitingMessages ?? [],
    waitingPrompts.map(({ text }) => text),
  );
  const sendNowFor = (messageId: string | null | undefined) =>
    canInterrupt && messageId ? () => onSendNow(messageId) : undefined;
  // Shown once the turn is over, so a click never lands mid-turn. While it's
  // shown, its question isn't shown again in the conversation.
  // Not while Claude asks permission: a click then would only wait.
  const openDecision =
    isOnline && sessionRow.state === "needs-you" && !sessionRow.isPromptShowing
      ? sessionRow.decision
      : undefined;

  const [isLoopOpen, setIsLoopOpen] = useState(false);
  const closeLoop = useCallback(() => setIsLoopOpen(false), []);
  const isPhone = useIsMobile();
  const [isRenaming, setIsRenaming] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const isAsking = isOnline && (sessionRow.permissionAsks?.length ?? 0) > 0;

  // The newest stays under the message box, so it isn't shown again in the conversation.
  const { progress } = sessionRow;
  const { shown: progressShown, dismiss: dismissProgress } = useProgressShown();
  const thisKey = sessionKey(sessionRow.machineId, sessionRow.sessionId);
  const shownProgress = progress && isProgressVisible(progressShown, thisKey, progress.id) ? progress : null;
  const [chatSize, setChatSize] = useChatSize();

  return (
    // zoom, not a bigger font: everything on the page grows together, marks and spacing too.
    <div
      className="flex min-h-0 flex-1 flex-col gap-(--slag-space-3) px-(--slag-space-5)"
      style={chatSize === 1 ? undefined : { zoom: chatSize }}
    >
      <div className="flex centered-measure flex-wrap items-center justify-end gap-(--slag-space-3) md:flex-nowrap">
        {/* Whole while a request waits, so it's clear where it would run.
            Otherwise a phone has it in the menu. */}
        <bdi
          className={`mr-auto min-w-0 font-mono text-xs break-all text-muted-foreground ${isAsking ? "w-full md:w-auto" : "hidden md:block"}`}
        >
          {sessionRow.path}
        </bdi>
        {sessionRow.account && <AccountTag account={sessionRow.account} />}
        <ChatSizePopover size={chatSize} onChange={setChatSize} />
        <HandoffPopover
          sessionRow={sessionRow}
          onHandOff={onHandOff}
          onChangeSettings={onChangeHandoff}
        />
        {/* A phone has it in the menu until there's a loop. */}
        <IconButton
          label={
            sessionRow.loop
              ? sessionRow.loop.hasEnded
                ? "Loop, ended"
                : "Loop, running"
              : "Loop"
          }
          icon={<RepeatIcon />}
          variant={
            sessionRow.loop && !sessionRow.loop.hasEnded ? "secondary" : "ghost"
          }
          className={`size-11 md:inline-flex md:size-8 ${sessionRow.loop ? "" : "hidden"}`}
          onClick={() => setIsLoopOpen(true)}
        />
        {isLoopOpen && (
          <LoopDialog
            sessionRow={sessionRow}
            notice={notice}
            onSave={onSaveLoop}
            onStop={onStopLoop}
            onClose={closeLoop}
          />
        )}
        {canInterrupt && (
          <IconButton
            label="Interrupt"
            icon={<CircleStopIcon />}
            className="size-11 md:size-8"
            onClick={onInterrupt}
          />
        )}
        <SessionStateBadge
          state={sessionRow.state}
          isMachineConnected={isOnline}
          link={sessionRow.link}
          isSelfStarted={sessionRow.isSelfStarted}
          manager={sessionRow.manager}
        />
        <ActionMenu
          label="Session actions"
          heading={sessionRow.path}
          actions={[
            // A wider screen has its button above.
            ...(isPhone ? [{ label: "Loop", icon: RepeatIcon, onChoose: () => setIsLoopOpen(true) }] : []),
            { label: "Rename", icon: PencilIcon, isDisabled: !isOnline, onChoose: () => setIsRenaming(true) },
            { label: "Stop", icon: SquareIcon, isDisabled: !isOnline, isDestructive: true, onChoose: () => setIsStopping(true) },
          ]}
        />
        <RenameDialog
          title="Rename session"
          currentName={isRenaming ? sessionRow.name : null}
          onClose={() => setIsRenaming(false)}
          onRename={async (typed) => {
            const name = toSessionName(typed);
            if (!name) return "Type a name";
            return onRename(name) ? null : "Not connected";
          }}
        />
        <StopSessionDialog
          name={isStopping ? sessionRow.name : null}
          onClose={() => setIsStopping(false)}
          onStop={() => {
            setIsStopping(false);
            onStop();
          }}
        />
      </div>
      <ImageSourceContext value={imageSource}>
        <Conversation
          entries={entries.filter(
            (entry) =>
              entry.entryId !== openDecision?.id &&
              entry.entryId !== progress?.id &&
              (progressShown.isShown || entry.kind !== "output" || entry.outputKind !== PROGRESS_KIND_NAME) &&
              !(entry.kind === "text" && entry.isReplaced),
          )}
        >
          {others.map(({ id, text }) => (
            <WaitingPromptBubble
              key={id}
              waitingPrompt={{ text, imagePreviewUrls: [] }}
              onSendNow={sendNowFor(id)}
            />
          ))}
          {waitingPrompts.map((waitingPrompt, index) => (
            <WaitingPromptBubble
              key={waitingPrompt.requestId ?? `${index}:${waitingPrompt.text}`}
              waitingPrompt={waitingPrompt}
              onSendNow={sendNowFor(ownIds[index])}
            />
          ))}
          {isWorking && (
            <Marker>
              <Loading label="Working" />
            </Marker>
          )}
        </Conversation>
      </ImageSourceContext>
      {/* The box comes first, so Tab goes from it to the buttons drawn above it. */}
      <div className="flex shrink-0 flex-col-reverse gap-2">
        {shownProgress && (
          <div className="centered-measure shrink-0">
            <ProgressStrip
              report={shownProgress}
              isOld={isProgressOld(shownProgress, sessionRow.loop, sessionRow.state)}
              onDismiss={() => dismissProgress(thisKey, shownProgress.id)}
            />
          </div>
        )}
        {/* Nothing sent mid-handoff would reach the new conversation. The box
            stays mounted, only hidden, so what's typed and attached is kept for after. */}
        {isHandingOff && (
          <div className="centered-measure flex shrink-0 items-center gap-(--slag-space-3) py-(--slag-space-4) text-muted-foreground">
            <Loading />
            Handing off…
          </div>
        )}
        <div className="centered-measure shrink-0" hidden={isHandingOff}>
          <MessageComposer
            draftKey={draftKey}
            canSend={isOnline && !isHandingOff}
            onSend={(text, images) => {
              const isSent = onSend(text, images);
              if (isSent) scrollToEnd({ behavior: "auto" });
              return isSent;
            }}
            returned={returned}
            onReturnedTaken={onReturnedTaken}
            controls={
              sessionRow.replyLevel && (
                <ReplyLength
                  level={sessionRow.replyLevel}
                  isOnline={isOnline}
                  onChange={onSetReplyLevel}
                />
              )
            }
          />
        </div>
        {/* Outside the conversation, so what waits on the person shows wherever they've scrolled. */}
        <div
          className={`flex centered-measure shrink-0 flex-col gap-2 overflow-y-auto empty:hidden ${isAsking ? "max-h-[55svh]" : "max-h-[40svh]"}`}
        >
          {sessionRow.permissionAsks?.map((ask) =>
            ask.questions ? (
              // Kept while offline, so what's been typed isn't lost.
              <QuestionsCard
                key={ask.id}
                questions={ask.questions}
                isOnline={isOnline}
                onAnswer={(answers) => onAnswerQuestions(ask.id, answers)}
                onDismiss={() => onAnswerPermission(ask.id, false)}
              />
            ) : (
              isOnline && (
                <PermissionCard
                  key={ask.id}
                  ask={ask}
                  onAnswer={(isAllowed) =>
                    onAnswerPermission(ask.id, isAllowed)
                  }
                />
              )
            ),
          )}
          {isOnline &&
            sessionRow.isPromptShowing &&
            !sessionRow.permissionAsks && (
              <Marker>
                <CircleAlertIcon aria-hidden />
                Not responding
              </Marker>
            )}
          {openDecision && (
            <DecisionCard
              key={openDecision.id}
              decision={openDecision}
              onChoose={(choice) => onAnswer(openDecision.id, choice)}
            />
          )}
          {notice && <p role="alert" className="text-sm text-destructive">{notice}</p>}
        </div>
      </div>
    </div>
  );
};
