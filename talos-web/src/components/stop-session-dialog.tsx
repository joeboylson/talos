import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReturnFocus } from "@/hooks/use-return-focus";

// Asks first: a stopped session can't be opened again.
// Its conversation and loop end, and it leaves the list.
export const StopSessionDialog = ({ name, onClose, onStop }: { name: string | null; onClose: () => void; onStop: () => void }) => {
  const returnFocus = useReturnFocus();
  return (
    <Dialog open={name !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined} {...returnFocus}>
        <DialogHeader>
          <DialogTitle className="break-words">Stop {name}?</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" className="h-11 rounded-full px-(--slag-space-5) md:h-9" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" className="h-11 rounded-full px-(--slag-space-5) md:h-9" onClick={onStop}>
            Stop
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
