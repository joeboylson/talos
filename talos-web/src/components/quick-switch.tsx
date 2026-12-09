import { ArrowRightLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/icon-button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { firstPick, nextPick, stillListed, type VisitedSession } from "@/recent-sessions";

// How long the pick rests before it opens, as letting go of Alt-Tab does.
const SWITCH_WAIT_MS = 2000;

type QuickSwitchProps = { sessions: (VisitedSession & { name: string })[]; openSession: VisitedSession | null; onOpen: (session: VisitedSession) => void };

// The list comes out from the left with nothing over the rest of the page, so
// the button stays where it is, and pressing it again moves the pick down. A
// click on a session opens it at once.
export const QuickSwitch = ({ sessions, openSession, onOpen }: QuickSwitchProps) => {
  const [pick, setPick] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const button = useRef<HTMLDivElement>(null);
  const close = () => {
    clearTimeout(timer.current);
    setPick(null);
  };
  const open = (session: VisitedSession) => {
    close();
    onOpen(session);
  };
  const latestSessions = useRef(sessions);
  useEffect(() => {
    latestSessions.current = sessions;
  }, [sessions]);
  const press = () => {
    const picked = pick === null ? firstPick(sessions, openSession) : nextPick(pick, sessions.length);
    setPick(picked);
    clearTimeout(timer.current);
    const pickedSession = sessions[picked]!;
    timer.current = setTimeout(() => {
      const listed = stillListed(latestSessions.current, pickedSession);
      if (listed) open(listed);
      else close();
    }, SWITCH_WAIT_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      <div ref={button} className="inline-flex">
        <IconButton label="Switch session" icon={<ArrowRightLeftIcon />} className="size-11 md:size-8" disabled={sessions.length === 0} aria-expanded={pick !== null} onClick={press} />
      </div>
      {/* Escape or a press anywhere else closes it without switching. */}
      <Sheet open={pick !== null} onOpenChange={(isOpen) => isOpen || close()} modal={false}>
        <SheetContent
          side="left"
          className="w-72 gap-0 sm:max-w-72"
          // The focus stays on the button, so Enter presses it again.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => button.current?.contains(event.target as Node) && event.preventDefault()}
        >
          <SheetHeader>
            <SheetTitle>Recent sessions</SheetTitle>
          </SheetHeader>
          <ul className="flex flex-col px-2">
            {sessions.map((session, index) => (
              <li key={`${session.machineName}/${session.sessionId}`}>
                <button
                  type="button"
                  aria-current={index === pick}
                  className="flex min-h-11 w-full min-w-0 items-baseline gap-2 rounded-sm px-2 text-left hover:bg-muted aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground md:min-h-9"
                  onClick={() => open(session)}
                >
                  <bdi className="min-w-0 truncate">{session.name}</bdi>
                  <bdi className="ml-auto shrink-0 text-sm text-muted-foreground">{session.machineName}</bdi>
                </button>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
};
