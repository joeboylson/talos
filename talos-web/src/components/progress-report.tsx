import { HistoryIcon } from "lucide-react";
import { progressPercent, type ProgressBar, type ProgressReport } from "talos-shared";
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
      className={`flex h-2 overflow-hidden rounded-full bg-muted ${className}`}
    >
      <div className="bg-primary" style={widthOf(bar.done)} />
      <div className="bg-primary/40" style={widthOf(bar.doing)} />
    </div>
  );
};

// atMs: when it came; missing in the conversation, where its place says when.
type ProgressReportViewProps = { report: ProgressReport; atMs?: number; isOld?: boolean };

export const ProgressReportView = ({ report, atMs, isOld = false }: ProgressReportViewProps) => (
  <section aria-label="Progress" className="flex w-full min-w-0 flex-col gap-2 rounded-md border p-3 text-sm">
    {(report.counts.length > 0 || atMs !== undefined) && (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {report.counts.map(({ label, count }, index) => (
          <span key={index}>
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
