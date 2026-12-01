import { ShieldQuestionIcon } from "lucide-react";
import { useId } from "react";
import { callDetailLabel, type PermissionAsk } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";

const BUTTON = "h-11 flex-1 rounded-full px-(--slag-space-5) sm:flex-none md:h-8";

// Claude Code asks whether a tool may run. Everything it would do is shown,
// never cut short, and the buttons come after all of it. If it can't all be
// shown, it can only be denied (the machine refuses an Allow too). The buttons
// have words: a wrong guess here runs something.
export const PermissionCard = ({ ask, onAnswer }: { ask: PermissionAsk; onAnswer: (isAllowed: boolean) => void }) => {
  const titleId = useId();
  return (
    <Item variant="outline" size="sm" className="shrink-0 items-start" role="group" aria-labelledby={titleId}>
      <ItemMedia variant="icon">
        <ShieldQuestionIcon role="img" aria-label="Permission" />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle id={titleId} className="break-all">
          {ask.tool}
        </ItemTitle>
        {!ask.details && <p className="text-sm text-destructive">Talos can't show all of this, so it can't be allowed.</p>}
      </ItemContent>
      {ask.details && ask.details.length > 0 && (
        <dl className="flex w-full min-w-0 flex-col gap-(--slag-space-3)">
          {ask.details.map(({ name, text }, index) => (
            // By position: React can leave out parts whose keys are the same.
            <div key={index} className="flex min-w-0 flex-col gap-(--slag-space-1)">
              <dt className="text-xs break-all text-muted-foreground">{callDetailLabel(ask.tool, name)}</dt>
              <dd className="rounded-sm bg-muted p-(--slag-space-3) font-mono text-xs break-all whitespace-pre-wrap">
                {text || <span className="text-muted-foreground italic">empty</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <ItemActions className="w-full justify-end">
        <Button variant="outline" className={BUTTON} onClick={() => onAnswer(false)}>
          Deny
        </Button>
        {ask.details && (
          <Button className={BUTTON} onClick={() => onAnswer(true)}>
            Allow
          </Button>
        )}
      </ItemActions>
    </Item>
  );
};
