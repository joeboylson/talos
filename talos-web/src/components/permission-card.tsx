import { ShieldQuestionIcon } from "lucide-react";
import { useId } from "react";
import type { PermissionAsk } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";

// Claude Code asks whether a tool may run. Allow or Deny answers it. What it
// would do is never cut short, and the buttons have words: a wrong guess here
// runs something.
export const PermissionCard = ({ ask, onAnswer }: { ask: PermissionAsk; onAnswer: (isAllowed: boolean) => void }) => {
  const askId = useId();
  return (
    <Item variant="outline" size="sm" className="shrink-0 items-start" role="group" aria-labelledby={askId}>
      <ItemMedia variant="icon">
        <ShieldQuestionIcon role="img" aria-label="Permission" />
      </ItemMedia>
      <ItemContent id={askId} className="min-w-0">
        <ItemTitle>{ask.tool}</ItemTitle>
        {ask.summary && <code className="text-xs break-all whitespace-pre-wrap text-muted-foreground">{ask.summary}</code>}
      </ItemContent>
      <ItemActions className="w-full justify-end sm:w-auto">
        <Button variant="outline" className="h-11 flex-1 rounded-full px-(--slag-space-5) sm:flex-none md:h-8" onClick={() => onAnswer(false)}>
          Deny
        </Button>
        <Button className="h-11 flex-1 rounded-full px-(--slag-space-5) sm:flex-none md:h-8" onClick={() => onAnswer(true)}>
          Allow
        </Button>
      </ItemActions>
    </Item>
  );
};
