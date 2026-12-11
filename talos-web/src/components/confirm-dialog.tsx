import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useReturnFocus } from "@/hooks/use-return-focus";

// What a confirm asks about: its title, what's approved (shown whole), the
// word on its button, and a reason field when the change needs one.
export type Confirming = {
  title: string;
  details?: ReactNode;
  confirmLabel: string;
  isDestructive?: boolean;
  reasonLabel?: string;
  // Resolves to null when done, or why it wasn't.
  onConfirm: (reason: string) => Promise<string | null>;
};

// Asks first, for anything a person approves or can't undo. Open while
// `confirming` is set; a refusal shows in it, so it can be tried again.
export const ConfirmDialog = ({ confirming, onClose }: { confirming: Confirming | null; onClose: () => void }) => {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const returnFocus = useReturnFocus();

  useEffect(() => {
    setReason("");
    setProblem(null);
  }, [confirming]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!confirming) return;
    setIsSending(true);
    const refused = await confirming.onConfirm(reason.trim()).finally(() => setIsSending(false));
    if (refused) return setProblem(refused);
    onClose();
  };

  return (
    <Dialog open={confirming !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined} {...returnFocus}>
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle className="break-words">{confirming?.title}</DialogTitle>
          </DialogHeader>
          {confirming?.details && <div className="flex min-w-0 flex-col gap-(--slag-space-3) break-words">{confirming.details}</div>}
          {confirming?.reasonLabel && (
            <Input
              className="h-11 md:h-9"
              value={reason}
              placeholder={confirming.reasonLabel}
              aria-label={confirming.reasonLabel}
              onChange={(event) => setReason(event.target.value)}
              autoComplete="off"
              autoFocus
              required
            />
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11 rounded-full px-(--slag-space-5) md:h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={confirming?.isDestructive ? "destructive" : "default"} className="h-11 rounded-full px-(--slag-space-5) md:h-9" disabled={isSending || (confirming?.reasonLabel !== undefined && reason.trim() === "")}>
              {confirming?.confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
