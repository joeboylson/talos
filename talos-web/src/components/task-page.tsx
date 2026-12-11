import { ArrowRightIcon, CheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { BoardView } from "talos-shared";
import { releaseTask, signalTask, tickRequirement } from "@/api";
import { HowMark, TaskFacts } from "@/components/board-parts";
import { Block } from "@/components/blocks";
import type { Confirming } from "@/components/confirm-dialog";
import { EmptyPage, PageBody, Row, Section } from "@/components/row-list";
import { Button } from "@/components/ui/button";
import { boardLocation, buildLocationPath, type PageLocation } from "@/hooks/use-page-path";
import { formatRunTime } from "@/loop-form";
import { subTasksOf } from "@/board-waits";

type TaskPageProps = {
  board: BoardView;
  taskId: string;
  onOpenPage: (location: PageLocation) => void;
  onConfirm: (confirming: Confirming) => void;
  thenReload: (change: Promise<string | null>) => Promise<string | null>;
};

// The owner a person can't tick for: a worker ticks its own in its report.
const WORKER_OWNER = "worker";
const ROUNDED_BUTTON = "h-11 rounded-full px-(--slag-space-5) md:h-9";

type HistoryLine = { atIso: string; key: string; content: ReactNode };

// One task: what it needs, what it waits for, and what happened to it, with
// the signals only a signed-in person gives: go-ahead, ticks and release.
export const TaskPage = ({ board, taskId, onOpenPage, onConfirm, thenReload }: TaskPageProps) => {
  const task = board.tasks.find((each) => each.id === taskId);
  if (!task) return <PageBody><EmptyPage>No such task</EmptyPage></PageBody>;
  const boardName = board.name;
  const step = board.steps.find((each) => each.name === task.step);
  const signal = step?.signal;
  const isWaitingForSignal = signal !== undefined && task.waitingFor.includes(`signal ${signal} has not arrived`);
  const subTasks = subTasksOf(board.tasks, task.id);
  const nextStep = step?.next[0];

  const askGoAhead = () =>
    signal &&
    onConfirm({
      title: `Go ahead with ${task.id}?`,
      details: (
        <>
          <p className="font-medium">{task.title}</p>
          <p className="flex flex-wrap items-center gap-(--slag-space-3) text-muted-foreground">
            <span className="tag">{task.step}</span>
            <ArrowRightIcon aria-label="then" className="size-3.5" />
            <span className="tag">{nextStep}</span>
          </p>
        </>
      ),
      confirmLabel: "Go ahead",
      onConfirm: () => thenReload(signalTask(boardName, task.id, signal)),
    });

  const askRelease = (reason: string) =>
    onConfirm({
      title: `Release ${task.id}?`,
      details: <p className="text-muted-foreground">{reason}</p>,
      confirmLabel: "Release",
      reasonLabel: "Why",
      onConfirm: (why) => thenReload(releaseTask(boardName, task.id, why)),
    });

  const history: HistoryLine[] = [
    ...task.history.map((visit, index) => ({
      atIso: visit.atIso,
      key: `visit-${index}`,
      content: (
        <>
          <p className="flex flex-wrap items-center gap-(--slag-space-3)">
            <span className="tag">{visit.step}</span>
            <ArrowRightIcon aria-label="to" className="size-3.5 text-muted-foreground" />
            <span className="tag">{visit.move}</span>
            {visit.isSentBack && <span className="tag text-warning">Sent back</span>}
          </p>
          {visit.note && <p className="break-words">{visit.note}</p>}
          {[...visit.spinoffs.map((title) => ["Spinoff", title]), ...visit.followups.map((title) => ["Follow-up", title])].map(([kind, title], foundIndex) => (
            <p key={foundIndex} className="flex flex-wrap items-baseline gap-(--slag-space-3) break-words">
              <span className="tag text-muted-foreground">{kind}</span>
              {title}
            </p>
          ))}
        </>
      ),
    })),
    ...task.notes.map((note, index) => ({
      atIso: note.atIso,
      key: `note-${index}`,
      content: (
        <p className="flex flex-wrap items-baseline gap-(--slag-space-3) break-words">
          <span className="tag text-muted-foreground">{note.by}</span>
          {note.text}
        </p>
      ),
    })),
  ].sort((a, b) => a.atIso.localeCompare(b.atIso));

  return (
    <PageBody
      actions={
        <>
          {task.heldBecause !== undefined && (
            <Button variant="outline" className={ROUNDED_BUTTON} onClick={() => askRelease(task.heldBecause!)}>
              Release
            </Button>
          )}
          {isWaitingForSignal && (
            <Button className={ROUNDED_BUTTON} onClick={askGoAhead}>
              Go ahead
            </Button>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-(--slag-space-3)">
        <h1 className="text-lg font-medium break-words">{task.title}</h1>
        <div className="flex flex-wrap items-center gap-(--slag-space-3) text-muted-foreground">
          <span className="tag">{task.id}</span>
          <span className="tag">{task.type}</span>
          <span className="inline-flex items-center gap-(--slag-space-2)">
            <HowMark how={step?.how ?? task.how} />
            <span className="tag">{task.step}</span>
          </span>
        </div>
        {task.heldBecause !== undefined && (
          <p className="flex flex-wrap items-baseline gap-(--slag-space-3) break-words">
            <span className="tag text-warning">Held</span>
            {task.heldBecause}
          </p>
        )}
        <TaskFacts task={task} subTaskCount={subTasks.length} />
      </div>
      {task.requirements.length > 0 && (
        <Section title="Requirements" count={task.requirements.length}>
          {task.requirements.map((requirement) => {
            const canTick = !requirement.isTicked && requirement.owner !== WORKER_OWNER;
            return (
              <li key={requirement.id} className="flex min-h-(--slag-space-7) items-center gap-(--slag-space-4) py-(--slag-space-3)">
                <Block fill={requirement.isTicked ? "done" : "none"} className={requirement.isTicked ? "text-success" : "text-muted-foreground"} />
                <div className="flex min-w-0 flex-1 flex-col gap-(--slag-space-1)">
                  <span className="break-words">{requirement.text}</span>
                  <span className="tag text-muted-foreground">
                    {requirement.owner} · {requirement.isTicked ? "Ticked" : "Not ticked"}
                  </span>
                </div>
                {canTick && (
                  <Button
                    variant="outline"
                    className="h-11 rounded-full px-(--slag-space-4) md:h-8"
                    aria-label={`Tick ${requirement.id}`}
                    onClick={() =>
                      onConfirm({
                        title: `Tick ${requirement.id}?`,
                        details: <p>{requirement.text}</p>,
                        confirmLabel: "Tick",
                        onConfirm: () => thenReload(tickRequirement(boardName, task.id, requirement.id)),
                      })
                    }
                  >
                    <CheckIcon aria-hidden />
                    Tick
                  </Button>
                )}
              </li>
            );
          })}
        </Section>
      )}
      {subTasks.length > 0 && (
        <Section title="Sub-tasks" count={subTasks.length}>
          {subTasks.map((subTask) => {
            const location = boardLocation({ boardName, taskId: subTask.id });
            return (
              <Row
                key={subTask.id}
                name={subTask.title}
                href={buildLocationPath(location)}
                onOpen={() => onOpenPage(location)}
                marks={<span className="tag shrink-0 text-muted-foreground">{subTask.step}</span>}
              />
            );
          })}
        </Section>
      )}
      {history.length > 0 && (
        <Section title="History" count={history.length}>
          {history.map((line) => (
            <li key={line.key} className="flex flex-col gap-(--slag-space-1) py-(--slag-space-3) md:flex-row md:gap-(--slag-space-4)">
              <time dateTime={line.atIso} className="tag shrink-0 whitespace-nowrap text-muted-foreground tabular-nums md:w-32 md:pt-1">
                {formatRunTime(Date.parse(line.atIso))}
              </time>
              <div className="flex min-w-0 flex-1 flex-col gap-(--slag-space-1)">{line.content}</div>
            </li>
          ))}
        </Section>
      )}
    </PageBody>
  );
};
