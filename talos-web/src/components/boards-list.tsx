import { LightbulbIcon } from "lucide-react";
import { fetchBoards } from "@/api";
import { IconMark } from "@/components/board-parts";
import { Loading } from "@/components/blocks";
import { EmptyPage, PageBody, Row } from "@/components/row-list";
import { boardLocation, buildLocationPath, type PageLocation } from "@/hooks/use-page-path";
import { useRefreshedLoad } from "@/hooks/use-refreshed-load";

// Every board: how many tasks are open and held, and whether a suggestion waits.
export const BoardsList = ({ onOpenPage }: { onOpenPage: (location: PageLocation) => void }) => {
  const { value: boards } = useRefreshedLoad(fetchBoards);
  if (boards === undefined) return <Loading label="Loading boards" className="mx-auto" />;
  return (
    <PageBody>
      {boards.length === 0 ? (
        <EmptyPage>No boards</EmptyPage>
      ) : (
        <ul className="border-b *:border-t" aria-label="Boards">
          {boards.map(({ id, name, open, held, hasSuggestion }) => {
            const location = boardLocation({ boardName: name, taskId: null });
            return (
              <Row
                key={id}
                name={name}
                href={buildLocationPath(location)}
                onOpen={() => onOpenPage(location)}
                marks={hasSuggestion && <IconMark icon={LightbulbIcon} label="Suggestion waiting" className="text-warning" />}
                aside={
                  <>
                    {held > 0 && <span className="tag text-warning tabular-nums">{held} held</span>}
                    <span className="tag tabular-nums">{open} open</span>
                  </>
                }
              />
            );
          })}
        </ul>
      )}
    </PageBody>
  );
};
