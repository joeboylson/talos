import { useEffect, useRef } from "react";

// Which timers start (things new since the last look) and which stop (things gone).
export const timerChanges = <Thing>(timed: ReadonlySet<Thing>, things: readonly Thing[]): { starting: Thing[]; stopping: Thing[] } => ({
  starting: things.filter((thing) => !timed.has(thing)),
  stopping: [...timed].filter((thing) => !things.includes(thing)),
});

// One timer per thing, from when it shows up until it's due or gone, so a
// change to the others never starts its wait over. A thing is the same one for
// as long as it's equal (===), so a changed record counts as a new one.
// Fires once per thing; onDue should move it on.
export const useTimerEach = <Thing>(things: readonly Thing[], waitMs: (thing: Thing) => number, onDue: (thing: Thing) => void) => {
  const timers = useRef(new Map<Thing, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const { starting, stopping } = timerChanges(new Set(timers.current.keys()), things);
    stopping.forEach((thing) => {
      clearTimeout(timers.current.get(thing));
      timers.current.delete(thing);
    });
    starting.forEach((thing) => timers.current.set(thing, setTimeout(() => onDue(thing), waitMs(thing))));
  }, [things, waitMs, onDue]);
  useEffect(() => {
    const running = timers.current;
    return () => {
      running.forEach(clearTimeout);
      running.clear();
    };
  }, []);
};
