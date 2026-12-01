import { CheckIcon, MessageCircleQuestionIcon, XIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { LIMITS, type AskedQuestion, type QuestionAnswer } from "talos-shared";
import { IconButton } from "@/components/icon-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { EMPTY_DRAFT, answersFrom, toggleChoice, typeAnswer, type AnswerDraft } from "@/question-answers";

type QuestionFieldProps = { asked: AskedQuestion; draft: AnswerDraft; onChange: (draft: AnswerDraft) => void };

const QuestionField = ({ asked, draft, onChange }: QuestionFieldProps) => {
  const questionId = useId();
  return (
    <div role="group" aria-labelledby={questionId} className="flex min-w-0 flex-col gap-2">
      <p id={questionId} className="break-words">
        <bdi>{asked.question}</bdi>
      </p>
      {asked.options.map(({ label, description }, choice) => {
        const isPicked = draft.choices.includes(choice);
        return (
          <Button
            key={choice}
            type="button"
            variant={isPicked ? "secondary" : "outline"}
            aria-pressed={isPicked}
            className="h-auto min-h-11 justify-start py-2 text-left whitespace-normal md:min-h-9"
            onClick={() => onChange(toggleChoice(draft, asked, choice))}
          >
            <span className="min-w-0 flex-1 break-words">
              <bdi className="block">{label}</bdi>
              {description && <bdi className="block text-xs font-normal text-muted-foreground">{description}</bdi>}
            </span>
            <CheckIcon aria-hidden className={isPicked ? "" : "invisible"} />
          </Button>
        );
      })}
      <Input
        value={draft.text}
        maxLength={LIMITS.maxOwnAnswerLength}
        placeholder="Other"
        aria-label={`Other: ${asked.question}`}
        autoComplete="off"
        className="h-11 shrink-0 md:h-9"
        onChange={(event) => onChange(typeAnswer(draft, asked, event.target.value))}
      />
    </div>
  );
};

type QuestionsCardProps = {
  questions: AskedQuestion[];
  isOnline: boolean;
  onAnswer: (answers: QuestionAnswer[]) => void;
  onDismiss: () => void;
};

// Claude's own questions, answered together. Dismissing them tells Claude no.
export const QuestionsCard = ({ questions, isOnline, onAnswer, onDismiss }: QuestionsCardProps) => {
  const [drafts, setDrafts] = useState<AnswerDraft[]>(() => questions.map(() => EMPTY_DRAFT));
  const answers = answersFrom(questions, drafts);
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (answers && isOnline) onAnswer(answers);
  };
  return (
    <Item asChild variant="outline" size="sm" className="items-start">
      <form aria-label="Questions" onSubmit={handleSubmit}>
        <ItemMedia variant="icon">
          <MessageCircleQuestionIcon aria-hidden />
        </ItemMedia>
        <ItemContent className="min-w-0 gap-4">
          {questions.map((asked, index) => (
            <QuestionField
              key={index}
              asked={asked}
              draft={drafts[index] ?? EMPTY_DRAFT}
              onChange={(draft) => setDrafts((current) => current.map((kept, at) => (at === index ? draft : kept)))}
            />
          ))}
        </ItemContent>
        <ItemActions className="w-full justify-end">
          <IconButton label="Dismiss" icon={<XIcon />} variant="outline" type="button" className="size-11 md:size-8" disabled={!isOnline} onClick={onDismiss} />
          <IconButton label="Answer" icon={<CheckIcon />} variant="default" type="submit" className="size-11 md:size-8" disabled={!isOnline || !answers} />
        </ItemActions>
      </form>
    </Item>
  );
};
