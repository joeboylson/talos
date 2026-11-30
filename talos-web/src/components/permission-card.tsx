import { CheckIcon, ShieldQuestionIcon, XIcon } from "lucide-react";
import { useId } from "react";
import type { PermissionAsk } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";

// Claude Code asks whether a tool may run. Allow or Deny answers it.
export const PermissionCard = ({ ask, onAnswer }: { ask: PermissionAsk; onAnswer: (isAllowed: boolean) => void }) => {
  const askId = useId();
  return (
    <Item variant="outline" size="sm" className="flex-nowrap" role="group" aria-labelledby={askId}>
      <ItemMedia variant="icon">
        <ShieldQuestionIcon role="img" aria-label="Permission" />
      </ItemMedia>
      <ItemContent id={askId} className="min-w-0">
        <ItemTitle>{ask.tool}</ItemTitle>
        {ask.summary && <code className="truncate text-xs text-muted-foreground">{ask.summary}</code>}
      </ItemContent>
      <ItemActions>
        <IconButton label="Allow" icon={<CheckIcon />} variant="default" size="icon-sm" onClick={() => onAnswer(true)} />
        <IconButton label="Deny" icon={<XIcon />} variant="outline" size="icon-sm" onClick={() => onAnswer(false)} />
      </ItemActions>
    </Item>
  );
};
