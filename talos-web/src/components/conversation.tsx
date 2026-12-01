import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SessionEntry } from "talos-shared";
import { EntryBoundary, SessionEntryView } from "@/components/session-entry";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { LOAD_OLDER_MARGIN } from "@/constants";
import { startOfOlder, startOfShown } from "@/conversation-window";

// shadcn guesses the height of rows off screen. A wrong guess moves what's
// being read when older rows load above it.
const REAL_HEIGHT = "[content-visibility:visible]";

// A session's entries, opened at the latest. Older ones are drawn only as
// they're scrolled to. children: what comes after the last entry.
export const Conversation = ({ entries, children }: { entries: SessionEntry[]; children?: ReactNode }) => {
  const viewport = useRef<HTMLDivElement>(null);
  const firstItem = useRef<HTMLDivElement>(null);
  const [firstPosition, setFirstPosition] = useState<number | null>(null);
  const start = startOfShown(entries, firstPosition);
  const shownFrom = entries[start]?.position ?? null;
  const olderFrom = start > 0 ? entries[startOfOlder(start)]?.position : undefined;

  // The first entries to come fix where the shown part starts.
  useEffect(() => {
    if (firstPosition === null && shownFrom !== null) setFirstPosition(shownFrom);
  }, [firstPosition, shownFrom]);

  // A new observer for each part always reports once, so parts keep loading
  // until they fill the screen.
  useEffect(() => {
    if (!firstItem.current || olderFrom === undefined) return;
    const observer = new IntersectionObserver(([seen]) => seen?.isIntersecting && setFirstPosition(olderFrom), {
      root: viewport.current,
      rootMargin: LOAD_OLDER_MARGIN,
    });
    observer.observe(firstItem.current);
    return () => observer.disconnect();
  }, [olderFrom]);

  const shown = entries.slice(start);
  return (
    <MessageScroller className="flex-1">
      <MessageScrollerViewport ref={viewport}>
        <MessageScrollerContent className="centered-measure gap-(--slag-space-5) py-(--slag-space-5)">
          {shown.map((entry, index) => {
            const isNextTool = entry.kind === "tool" && shown[index - 1]?.kind === "tool";
            return (
              <MessageScrollerItem
                key={entry.entryId}
                ref={index === 0 ? firstItem : undefined}
                messageId={entry.entryId}
                className={cn(REAL_HEIGHT, isNextTool && "-mt-3")}
              >
                <EntryBoundary>
                  <SessionEntryView entry={entry} />
                </EntryBoundary>
              </MessageScrollerItem>
            );
          })}
          {children}
        </MessageScrollerContent>
      </MessageScrollerViewport>
      {/* Its own inset-s-1/2 makes no style in this build, so it isn't centered.
          It sets a border color, but no border. */}
      <MessageScrollerButton className="left-1/2 border" />
    </MessageScroller>
  );
};
