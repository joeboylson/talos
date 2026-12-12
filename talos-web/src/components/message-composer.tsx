import { ArrowUpIcon, ImagePlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { IconButton } from "@/components/icon-button";
import { Attachment, AttachmentActions, AttachmentGroup, AttachmentMedia } from "@/components/ui/attachment";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@/components/ui/input-group";
import { DEFAULT_FOCUS, hasMouse } from "@/default-focus";
import { canSendMessage, isSendKey, settledImages, takeImagesThatFit } from "@/compose-message";
import { prepareImage, previewSentImage, type PreparedImage } from "@/images";
import type { ReturnedMessage } from "@/page-state";
import { LIMITS } from "talos-shared";

// onSend: false when it couldn't be sent, so what was typed stays.
// returned: messages given back (they waited and won't go in), added to
// what's typed, with their images; onReturnedTaken says they're in.
// draftKey: the session the typed text is kept for, in this browser, so a
// refresh or a dropped connection doesn't lose it. canSend: false while the
// session can't be reached; typing still works.
type MessageComposerProps = {
  draftKey: string;
  canSend?: boolean;
  onSend: (text: string, images: PreparedImage[]) => boolean;
  returned?: ReturnedMessage;
  onReturnedTaken?: () => void;
  // More controls, beside the attach button.
  controls?: ReactNode;
};

const imagesOf = (files: Iterable<File>): File[] => [...files].filter((file) => file.type.startsWith("image/"));

// Browser storage can be off or full (a private window); the draft is only a
// convenience, so then it just isn't kept.
const DRAFT_PREFIX = "talos:draft:";
const readDraft = (draftKey: string): string => {
  try {
    return localStorage.getItem(`${DRAFT_PREFIX}${draftKey}`) ?? "";
  } catch {
    return "";
  }
};
const saveDraft = (draftKey: string, text: string): void => {
  try {
    if (text) localStorage.setItem(`${DRAFT_PREFIX}${draftKey}`, text);
    else localStorage.removeItem(`${DRAFT_PREFIX}${draftKey}`);
  } catch {
    // Not kept; see readDraft.
  }
};
// All of them on sign-out, so the next person on this browser doesn't see
// them; otherwise those of sessions that ended.
export const clearDrafts = (isKept: (draftKey: string) => boolean = () => false): void => {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    const draftKeys = keys.filter((key): key is string => key?.startsWith(DRAFT_PREFIX) ?? false);
    draftKeys.filter((key) => !isKept(key.slice(DRAFT_PREFIX.length))).forEach((key) => localStorage.removeItem(key));
  } catch {
    // Nothing was kept; see readDraft.
  }
};

// The box for a new message. Images come from the attach button or from
// pasting.
export const MessageComposer = ({ draftKey, canSend: isReachable = true, onSend, returned, onReturnedTaken, controls }: MessageComposerProps) => {
  const [typedText, setTypedText] = useState(() => readDraft(draftKey));
  useEffect(() => saveDraft(draftKey, typedText), [draftKey, typedText]);
  const [images, setImages] = useState<PreparedImage[]>([]);
  // Each preview holds its image in the browser until it's freed.
  const shownImages = useRef(images);
  useEffect(() => {
    shownImages.current = images;
  }, [images]);
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      shownImages.current.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
    };
  }, []);

  // The parent forgets it only on its next render, so a second run of this
  // (StrictMode does one) would add it twice.
  const lastTaken = useRef<ReturnedMessage | undefined>(undefined);
  useEffect(() => {
    if (!returned || returned === lastTaken.current) return;
    lastTaken.current = returned;
    setTypedText((current) => (current.trim() ? `${returned.text}\n\n${current}` : returned.text));
    const returnedImages = returned.images.map(previewSentImage);
    setImages((current) => {
      const kept = [...returnedImages, ...current];
      kept.slice(LIMITS.maxImagesPerMessage).forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
      return kept.slice(0, LIMITS.maxImagesPerMessage);
    });
    onReturnedTaken?.();
  }, [returned, onReturnedTaken]);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (hasMouse()) textareaRef.current?.focus({ preventScroll: true });
  }, []);

  const canAddImages = images.length < LIMITS.maxImagesPerMessage;
  const canSend = isReachable && canSendMessage(typedText, images.length);

  // Adds can overlap (a paste while an attach prepares), so what's past the
  // limit is only known once they land; its previews are freed then, or all of
  // them if the box is gone by then.
  const addImages = async (files: File[]) => {
    const { added, problem: firstProblem } = settledImages(await Promise.allSettled(takeImagesThatFit(files, images.length).map(prepareImage)));
    if (!isMounted.current) return added.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
    if (firstProblem) setProblem(firstProblem);
    setImages((current) => {
      const kept = [...current, ...added];
      kept.slice(LIMITS.maxImagesPerMessage).forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
      return kept.slice(0, LIMITS.maxImagesPerMessage);
    });
  };

  const removeImage = (previewUrl: string) => {
    URL.revokeObjectURL(previewUrl);
    setImages((current) => current.filter((image) => image.previewUrl !== previewUrl));
  };

  const sendMessage = () => {
    if (!canSend || !onSend(typedText, images)) return;
    setTypedText("");
    setImages([]);
    setProblem(null);
  };
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    sendMessage();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isSendKey(event)) return;
    event.preventDefault();
    sendMessage();
  };
  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedImages = imagesOf(event.clipboardData.files);
    if (pastedImages.length === 0) return;
    event.preventDefault();
    void addImages(pastedImages);
  };

  return (
    <form onSubmit={handleSubmit}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Image files"
        onChange={(event) => {
          void addImages(imagesOf(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <InputGroup className="rounded-lg bg-background">
        {images.length > 0 && (
          <InputGroupAddon align="block-start">
            <AttachmentGroup>
              {images.map(({ previewUrl }) => (
                <Attachment key={previewUrl} orientation="vertical" size="sm">
                  <AttachmentMedia variant="image">
                    <img src={previewUrl} alt="" />
                  </AttachmentMedia>
                  <AttachmentActions>
                    <IconButton label="Remove image" icon={<XIcon />} variant="secondary" size="icon-xs" type="button" onClick={() => removeImage(previewUrl)} />
                  </AttachmentActions>
                </Attachment>
              ))}
            </AttachmentGroup>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={textareaRef}
          {...DEFAULT_FOCUS}
          value={typedText}
          maxLength={LIMITS.maxSentTextLength}
          onChange={(event) => setTypedText(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          aria-label="Message"
          className="max-h-48 min-h-11 md:text-base"
        />
        <InputGroupAddon align="block-end">
          <IconButton
            label="Attach image"
            icon={<ImagePlusIcon />}
            size="icon-sm"
            type="button"
            className="size-11 rounded-full md:size-8"
            disabled={!canAddImages}
            onClick={() => fileInputRef.current?.click()}
          />
          {controls}
          {problem && <p role="alert" className="min-w-0 text-xs text-destructive">{problem}</p>}
          <IconButton label="Send" icon={<ArrowUpIcon />} variant="default" size="icon-sm" type="submit" className="ml-auto size-11 rounded-full md:size-8" disabled={!canSend} />
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
};
