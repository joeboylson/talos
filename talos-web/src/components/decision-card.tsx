import { MessageCircleQuestionIcon } from "lucide-react";
import { useId } from "react";
import type { SessionDecision } from "talos-shared";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { numberChoices } from "@/decision-choices";

// A question the session asked while working. A choice answers it by its
// position; the message box below answers in the person's own words.
export const DecisionCard = ({ decision, onChoose }: { decision: SessionDecision; onChoose: (choice: number) => void }) => {
  const questionId = useId();
  return (
    <Item variant="outline" size="sm" role="group" aria-labelledby={questionId}>
      <ItemMedia variant="icon">
        <MessageCircleQuestionIcon role="img" aria-label="Decision" />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <p id={questionId} className="text-base break-words">
          {decision.question}
        </p>
      </ItemContent>
      <ItemActions className="w-full flex-wrap">
          {numberChoices(decision).map(({ label, choice }) => (
            <Button
              key={`${choice}:${label}`}
              variant="outline"
              size="sm"
              className="h-auto min-h-11 py-1.5 whitespace-normal md:min-h-8 text-left break-words"
              onClick={() => onChoose(choice)}
            >
              {label}
            </Button>
          ))}
      </ItemActions>
    </Item>
  );
};
