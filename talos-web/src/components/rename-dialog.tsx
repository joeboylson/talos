import { CheckIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { IconButton } from "@/components/icon-button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useReturnFocus } from "@/hooks/use-return-focus";
import { LIMITS } from "talos-shared";

type RenameDialogProps = {
  title: string;
  currentName: string | null;
  onClose: () => void;
  // Resolves to null when renamed, or the reason it wasn't.
  onRename: (name: string) => Promise<string | null>;
};

// Open while currentName is set; the field starts with the current name.
export const RenameDialog = ({ title, currentName, onClose, onRename }: RenameDialogProps) => {
  const [typedName, setTypedName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const returnFocus = useReturnFocus();

  useEffect(() => {
    setTypedName(currentName ?? "");
    setProblem(null);
  }, [currentName]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    const renameProblem = await onRename(typedName).finally(() => setIsSaving(false));
    if (renameProblem) return setProblem(renameProblem);
    onClose();
  };

  return (
    <Dialog open={currentName !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined} {...returnFocus}>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="flex gap-2">
            <Input
              className="h-11 md:h-9"
              value={typedName}
              maxLength={LIMITS.maxNameTextLength}
              onChange={(event) => setTypedName(event.target.value)}
              autoComplete="off"
              autoFocus
              required
            />
            <IconButton label="Save" icon={<CheckIcon />} variant="default" type="submit" className="size-11 md:size-9" disabled={isSaving} />
          </div>
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        </form>
      </DialogContent>
    </Dialog>
  );
};
