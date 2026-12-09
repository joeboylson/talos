import { cn } from "cn";
import { ChevronDownIcon, ChevronUpIcon, HistoryIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { progressPercent, type ProgressBar, type ProgressReport } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { formatRunTime } from "@/loop-form";

type ProgressMeterProps = { bar: Omit<ProgressBar, "label">; label: string; className?: string };

// Done, then being worked on, then not started.
export const ProgressMeter = ({ bar, label, className = "" }: ProgressMeterProps) => {
  const widthOf = (count: number) => ({ width: `${(count / bar.total) * 100}%` });
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={bar.total}
      aria-valuenow={bar.done}
      aria-valuetext={`${bar.done} done, ${bar.doing} in progress, ${bar.total - bar.done - bar.doing} not started`}
      // Each part starts at the left and covers the one below, so the dots line up.
      className={cn("block-none relative h-[calc(var(--dot)*7)] text-foreground/50", className)}
    >
      {bar.doing > 0 && (
        <div className="absolute inset-y-0 left-0 min-w-2 bg-background text-foreground" style={widthOf(bar.done + bar.doing)}>
          <div className="block-doing size-full" />
        </div>
      )}
      {bar.done > 0 && <div className="block-done absolute inset-y-0 left-0 min-w-1 text-foreground" style={widthOf(bar.done)} />}
    </div>
  );
};

// atMs: when it came; missing in the conversation, where its place says when.
type ProgressReportViewProps = { report: ProgressReport; atMs?: number; isOld?: boolean };

export const ProgressReportView = ({ report, atMs, isOld = false }: ProgressReportViewProps) => (
  <section aria-label="Progress" className="flex w-full min-w-0 flex-col gap-(--slag-space-4) border-y py-(--slag-space-4) text-sm">
    {(report.counts.length > 0 || atMs !== undefined) && (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {report.counts.map(({ label, count }, index) => (
          <span key={index} className="tag">
            {count} <bdi>{label}</bdi>
          </span>
        ))}
        {atMs !== undefined && (
          <span className="ml-auto inline-flex items-center gap-1">
            {isOld && <HistoryIcon role="img" aria-label="Old" className="size-3.5" />}
            {formatRunTime(atMs)}
          </span>
        )}
      </div>
    )}
    {report.bars.map((bar, index) => (
      <div key={index} className={`flex flex-col gap-1 ${isOld ? "opacity-50" : ""}`}>
        <div className="flex justify-between gap-3">
          <bdi className="min-w-0 truncate">{bar.label}</bdi>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {bar.done}/{bar.total} · {progressPercent(bar)}%
          </span>
        </div>
        <ProgressMeter bar={bar} label={bar.label} />
      </div>
    ))}
    {report.notes.length > 0 && (
      <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs ${isOld ? "opacity-50" : ""}`}>
        {report.notes.map(({ label, text }, index) => (
          <div key={index} className="contents">
            <dt className="text-muted-foreground">
              <bdi>{label}</bdi>
            </dt>
            <dd className="min-w-0 break-words">
              <bdi>{text}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    )}
  </section>
);

// The newest report, under the message box: a few thin bars at a time, with
// arrows for the rest. The whole report is in the conversation's earlier ones.
const BARS_AT_ONCE = 3;
// onDismiss: hides it until a newer one comes.
type ProgressStripProps = { report: ProgressReport; isOld?: boolean; onDismiss: () => void };

export const ProgressStrip = ({ report, isOld = false, onDismiss }: ProgressStripProps) => {
  const [firstShown, setFirstShown] = useState(0);
  const pageCount = Math.ceil(report.bars.length / BARS_AT_ONCE);
  // A newer report can have fewer bars than the page that was open.
  const first = Math.min(firstShown, (pageCount - 1) * BARS_AT_ONCE);
  if (report.bars.length === 0) return null;
  return (
    <section aria-label="Progress" className={cn("flex w-full min-w-0 items-center gap-(--slag-space-3) text-xs", isOld && "opacity-50")}>
      <ul className="flex min-w-0 flex-1 flex-col gap-1">
        {report.bars.slice(first, first + BARS_AT_ONCE).map((bar, index) => (
          <li key={first + index} className="flex min-w-0 flex-col gap-0.5">
            <div className="flex justify-between gap-3">
              <bdi className="min-w-0 truncate">{bar.label}</bdi>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {bar.done}/{bar.total}
              </span>
            </div>
            <ProgressMeter bar={bar} label={bar.label} className="h-[calc(var(--dot)*3)]" />
          </li>
        ))}
      </ul>
      {pageCount > 1 && (
        <div className="flex shrink-0 flex-col">
          <IconButton label="Earlier bars" icon={<ChevronUpIcon />} className="size-11 md:size-6" disabled={first === 0} onClick={() => setFirstShown(first - BARS_AT_ONCE)} />
          <IconButton label="Later bars" icon={<ChevronDownIcon />} className="size-11 md:size-6" disabled={first + BARS_AT_ONCE >= report.bars.length} onClick={() => setFirstShown(first + BARS_AT_ONCE)} />
        </div>
      )}
      <IconButton label="Dismiss progress" icon={<XIcon />} className="size-11 shrink-0 self-start md:size-6" onClick={onDismiss} />
    </section>
  );
};
