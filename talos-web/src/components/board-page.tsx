import { CheckIcon, KanbanIcon, LightbulbIcon, MessageCircleQuestionIcon, SquareIcon } from "lucide-react";
import { useCallback, useId, useState, type FormEvent } from "react";
import { DONE_STEP, type BoardQuestion, type BoardSuggestion, type BoardView, type MachineSummary, type ManagerView } from "talos-shared";
import { acceptSuggestion, answerBoardQuestion, fetchBoard, fetchManagers, rejectSuggestion, stopManager } from "@/api";
import { HeldTag, HowMark, IconMark, TaskFacts } from "@/components/board-parts";
import { Block, Loading } from "@/components/blocks";
import { ConfirmDialog, type Confirming } from "@/components/confirm-dialog";
import { IconButton } from "@/components/icon-button";
import { EmptyPage, PageBody, Row, Section } from "@/components/row-list";
import { TaskPage } from "@/components/task-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { boardLocation, buildLocationPath, type BoardAddress, type PageLocation } from "@/hooks/use-page-path";
import { useRefreshedLoad } from "@/hooks/use-refreshed-load";
import { subTasksOf } from "@/board-waits";

type SessionPlace = { machineId: string; machineName: string; sessionId: string };

export type BoardAreaProps = {
  address: BoardAddress;
  machines: MachineSummary[] | null;
  onOpenPage: (location: PageLocation) => void;
  // False when it couldn't be sent.
  onStopSession: (machineId: string, sessionId: string) => boolean;
};

const ROUNDED_BUTTON = "h-11 rounded-full px-(--slag-space-5) md:h-8";
const SHOWN_TEXT = "rounded-md bg-muted px-(--slag-space-3) py-(--slag-space-2) whitespace-pre-wrap";
const SESSION_STILL_RUNNING = "Stopped; its session is still running";

// Shown whole, since accepting it changes the step's instructions: the step,
// what's wrong, the evidence, the line it adds and why.
const SuggestionCard = ({ suggestion, onAccept, onReject }: { suggestion: BoardSuggestion; onAccept: () => void; onReject: () => void }) => {
  const titleId = useId();
  return (
    <Item variant="outline" size="sm" role="group" aria-labelledby={titleId} className="items-start">
      <ItemMedia variant="icon">
        <LightbulbIcon role="img" aria-label="Suggestion" />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-(--slag-space-3)">
        <p id={titleId} className="flex flex-wrap items-center gap-(--slag-space-3)">
          <span className="tag text-muted-foreground">Step</span>
          <bdi className="font-medium">{suggestion.step}</bdi>
        </p>
        <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-(--slag-space-4) gap-y-(--slag-space-2) break-words">
          <dt className="tag pt-1 text-muted-foreground">Problem</dt>
          <dd className="min-w-0">{suggestion.problem}</dd>
          <dt className="tag pt-1 text-muted-foreground">Evidence</dt>
          <dd className="min-w-0">
            <ul className="list-disc pl-(--slag-space-4)">
              {suggestion.evidence.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </dd>
          <dt className="tag pt-1 text-muted-foreground">Change</dt>
          <dd className={`min-w-0 font-mono text-sm ${SHOWN_TEXT}`}>{suggestion.change}</dd>
          <dt className="tag pt-1 text-muted-foreground">Why</dt>
          <dd className="min-w-0">{suggestion.why}</dd>
        </dl>
      </ItemContent>
      <ItemActions className="w-full justify-end">
        <Button variant="outline" className={ROUNDED_BUTTON} onClick={onReject}>
          Reject
        </Button>
        <Button className={ROUNDED_BUTTON} onClick={onAccept}>
          Accept
        </Button>
      </ItemActions>
    </Item>
  );
};

// A question from a report, answered in the owner's own words. One that
// blocks shipping asks first, so a stray Enter can't send a half answer.
const QuestionItem = ({ question, onAnswer, onConfirm }: { question: BoardQuestion; onAnswer: (answer: string) => Promise<string | null>; onConfirm: (confirming: Confirming) => void }) => {
  const [answer, setAnswer] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const questionId = useId();
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const sent = answer.trim();
    if (question.blocksShipping)
      return onConfirm({
        title: `Answer ${question.id}?`,
        details: (
          <>
            <p>{question.text}</p>
            <p className={SHOWN_TEXT}>{sent}</p>
          </>
        ),
        confirmLabel: "Send",
        onConfirm: () => onAnswer(sent),
      });
    setIsSending(true);
    setProblem(await onAnswer(sent).finally(() => setIsSending(false)));
  };
  return (
    <li className="flex flex-col gap-(--slag-space-3) py-(--slag-space-4)">
      <div className="flex flex-wrap items-center gap-(--slag-space-3)">
        <span className="tag text-muted-foreground">{question.task}</span>
        {question.blocksShipping && <span className="tag text-warning">Blocks shipping</span>}
      </div>
      <p id={questionId} className="break-words">
        {question.text}
      </p>
      <form className="flex gap-(--slag-space-3)" onSubmit={handleSubmit}>
        <Input className="h-11 md:h-9" value={answer} aria-labelledby={questionId} placeholder="Answer" autoComplete="off" required onChange={(event) => setAnswer(event.target.value)} />
        <IconButton label={`Answer ${question.id}`} icon={<CheckIcon />} variant="default" type="submit" className="size-11 md:size-9" disabled={isSending || answer.trim() === ""} />
      </form>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </li>
  );
};

// A manager's share in short tags: the whole board when its scope names nothing.
const scopeTags = ({ scope }: ManagerView): string[] => {
  const named = [...(scope.steps ?? []), ...(scope.types ?? []), ...(scope.tasks ?? []).map((task) => (scope.children ? `${task}+` : task))];
  return named.length === 0 ? ["All"] : named;
};

const HOUR_MS = 3_600_000;
const limitsUsed = ({ limits, stepsDone, startedAt, isRunning }: ManagerView): string[] => {
  const hours = isRunning && startedAt ? (Date.now() - Date.parse(startedAt)) / HOUR_MS : 0;
  return [
    `${stepsDone}${limits.steps === undefined ? "" : `/${limits.steps}`} steps`,
    ...(limits.hours === undefined ? [] : [`${hours.toFixed(1)}/${limits.hours}h`]),
    ...(limits.usage === undefined ? [] : [`usage ${limits.usage}%`]),
  ];
};

const ManagerItem = ({ manager, session, onOpenPage, onStop }: { manager: ManagerView; session: SessionPlace | null; onOpenPage: BoardAreaProps["onOpenPage"]; onStop: () => void }) => {
  const location: PageLocation = { pageKind: "sessions", machineName: session?.machineName ?? null, sessionId: session?.sessionId ?? null };
  const details = (
    <div className="flex flex-wrap items-center gap-x-(--slag-space-4) gap-y-(--slag-space-1) text-muted-foreground">
      {scopeTags(manager).map((tag) => (
        <span key={tag} className="tag">
          {tag}
        </span>
      ))}
      {limitsUsed(manager).map((used) => (
        <span key={used} className="tag tabular-nums">
          {used}
        </span>
      ))}
    </div>
  );
  const status = (
    <span className="inline-flex items-center gap-(--slag-space-3)">
      <Block fill={manager.isRunning ? "doing" : "none"} className={manager.isRunning ? "text-info" : "text-muted-foreground"} />
      <span className="tag">{manager.isRunning ? "Running" : "Stopped"}</span>
    </span>
  );
  const stop = manager.isRunning && <IconButton label={`Stop ${manager.name}`} icon={<SquareIcon />} className="size-11 md:size-8" onClick={onStop} />;
  // Its session's page, while it has one here.
  if (session)
    return (
      <Row name={manager.name} href={buildLocationPath(location)} onOpen={() => onOpenPage(location)} icon={<IconMark icon={KanbanIcon} label="Manager" />} aside={status} menu={stop}>
        {details}
      </Row>
    );
  return (
    <li className="flex min-h-(--slag-space-7) items-center gap-(--slag-space-4) py-(--slag-space-3)">
      <IconMark icon={KanbanIcon} label="Manager" />
      <div className="flex min-w-0 flex-1 flex-col gap-(--slag-space-1)">
        <bdi className="truncate font-medium">{manager.name}</bdi>
        {details}
      </div>
      <div className="flex shrink-0 items-center text-sm text-muted-foreground">{status}</div>
      {stop}
    </li>
  );
};

const findManagerSession = (machines: MachineSummary[] | null, manager: ManagerView): SessionPlace | null =>
  (machines ?? [])
    .flatMap(({ machineId, machineName, sessions }) => (sessions ?? []).filter((session) => session.sessionId === manager.sessionId).map(({ sessionId }) => ({ machineId, machineName, sessionId })))
    .at(0) ?? null;

type Loaded = { board: BoardView | null; managers: ManagerView[] };

// A board, or one of its tasks: both from one load of the board.
export const BoardArea = ({ address, machines, onOpenPage, onStopSession }: BoardAreaProps) => {
  const { boardName, taskId } = address;
  const load = useCallback(async (): Promise<Loaded> => {
    // Without the managers the board still shows, just with none listed.
    const [board, managers] = await Promise.all([fetchBoard(boardName), fetchManagers().catch((): ManagerView[] => [])]);
    return { board, managers: managers.filter((manager) => manager.board === boardName) };
  }, [boardName]);
  const { value: loaded, hasFailed, reload } = useRefreshedLoad(load);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  // Every change loads the board again, done or refused.
  const thenReload = async (change: Promise<string | null>): Promise<string | null> => {
    const problem = await change;
    await reload();
    return problem;
  };

  if (loaded === undefined && hasFailed) return <PageBody><EmptyPage>Couldn't load the board</EmptyPage></PageBody>;
  if (loaded === undefined) return <Loading label="Loading the board" className="mx-auto" />;
  const { board, managers } = loaded;
  if (board === null) return <PageBody><EmptyPage>No such board</EmptyPage></PageBody>;
  const confirmDialog = <ConfirmDialog confirming={confirming} onClose={() => setConfirming(null)} />;

  if (taskId !== null)
    return (
      <>
        <TaskPage board={board} taskId={taskId} onOpenPage={onOpenPage} onConfirm={setConfirming} thenReload={thenReload} />
        {confirmDialog}
      </>
    );

  const openTask = (id: string) => onOpenPage(boardLocation({ boardName, taskId: id }));
  const taskRows = (step: string) =>
    board.tasks
      .filter((task) => task.step === step)
      .map((task) => (
        <Row
          key={task.id}
          name={task.title}
          href={buildLocationPath(boardLocation({ boardName, taskId: task.id }))}
          onOpen={() => openTask(task.id)}
          marks={<span className="tag shrink-0 text-muted-foreground">{task.type}</span>}
          aside={task.heldBecause ? <HeldTag reason={task.heldBecause} /> : task.step === DONE_STEP ? <Block fill="done" className="text-success" /> : undefined}
        >
          <TaskFacts task={task} subTaskCount={subTasksOf(board.tasks, task.id).length} />
        </Row>
      ));
  const doneCount = board.tasks.filter((task) => task.step === DONE_STEP).length;
  const { suggestion, questions } = board;

  return (
    <PageBody>
      {suggestion && (
        <SuggestionCard
          suggestion={suggestion}
          onAccept={() =>
            setConfirming({
              title: `Accept the change to ${suggestion.step}?`,
              details: <p className={`font-mono text-sm ${SHOWN_TEXT}`}>{suggestion.change}</p>,
              confirmLabel: "Accept",
              onConfirm: () => thenReload(acceptSuggestion(boardName, suggestion)),
            })
          }
          onReject={() =>
            setConfirming({ title: `Reject the change to ${suggestion.step}?`, confirmLabel: "Reject", isDestructive: true, reasonLabel: "Why", onConfirm: (why) => thenReload(rejectSuggestion(boardName, suggestion, why)) })
          }
        />
      )}
      {questions.length > 0 && (
        <Section title="Questions" count={questions.length} mark={<MessageCircleQuestionIcon aria-hidden className="size-3.5" />}>
          {questions.map((question) => (
            <QuestionItem key={question.id} question={question} onAnswer={(answer) => thenReload(answerBoardQuestion(boardName, question.id, answer))} onConfirm={setConfirming} />
          ))}
        </Section>
      )}
      {board.steps.map((step) => {
        const rows = taskRows(step.name);
        return (
          <Section key={step.name} title={step.name} count={rows.length} mark={<HowMark how={step.how} />}>
            {rows}
          </Section>
        );
      })}
      {doneCount > 0 && (
        <Section title="Done" count={doneCount} mark={<Block fill="done" className="text-success" />}>
          {taskRows(DONE_STEP)}
        </Section>
      )}
      {managers.length > 0 && (
        <Section title="Managers" count={managers.length}>
          {managers.map((manager) => {
            const session = findManagerSession(machines, manager);
            return (
              <ManagerItem
                key={manager.name}
                manager={manager}
                session={session}
                onOpenPage={onOpenPage}
                onStop={() =>
                  setConfirming({
                    title: `Stop ${manager.name}?`,
                    confirmLabel: "Stop",
                    isDestructive: true,
                    // Its token stops working, then its session ends, as `talos managers <name> stop` does.
                    onConfirm: async (): Promise<string | null> => {
                      const problem = await thenReload(stopManager(manager.name));
                      if (problem !== null || !session) return problem;
                      return onStopSession(session.machineId, session.sessionId) ? null : SESSION_STILL_RUNNING;
                    },
                  })
                }
              />
            );
          })}
        </Section>
      )}
      {confirmDialog}
    </PageBody>
  );
};
