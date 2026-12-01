import { ImageOffIcon } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { LoadedImage } from "@/image-loader";
import { previewSentImage } from "@/images";

// How the open session's images load; null while its machine is offline.
export type ImageSource = (imageId: string, signal: AbortSignal) => Promise<LoadedImage>;
export const ImageSourceContext = createContext<ImageSource | null>(null);

// An image a session showed. One that can't load says why, and a click tries again.
export const ChatImage = ({ imageId, caption }: { imageId: string; caption: string }) => {
  const loadImage = useContext(ImageSourceContext);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tryNumber, setTryNumber] = useState(0);

  useEffect(() => {
    if (!loadImage || previewUrl) return;
    setProblem(null);
    const stop = new AbortController();
    void loadImage(imageId, stop.signal).then((loaded) => {
      if (stop.signal.aborted) return;
      if ("problem" in loaded) setProblem(loaded.problem);
      else setPreviewUrl(previewSentImage(loaded.image).previewUrl);
    });
    return () => stop.abort();
  }, [loadImage, imageId, previewUrl, tryNumber]);

  useEffect(() => () => void (previewUrl && URL.revokeObjectURL(previewUrl)), [previewUrl]);

  if (previewUrl) {
    return (
      <figure className="flex flex-col items-start gap-1">
        <img src={previewUrl} alt={caption} className="max-h-[70svh] max-w-full rounded-md border" />
        <figcaption aria-hidden className="max-w-full text-xs break-words text-muted-foreground">
          {caption}
        </figcaption>
      </figure>
    );
  }
  if (loadImage && !problem) return <Spinner aria-label={`Loading ${caption}`} />;
  return (
    <Button
      variant="outline"
      className="h-auto max-w-full justify-start py-2 text-left whitespace-normal"
      aria-label={`Try again: ${caption}`}
      disabled={!loadImage}
      onClick={() => setTryNumber((current) => current + 1)}
    >
      <ImageOffIcon />
      <span className="min-w-0 break-words">
        {caption}
        {problem && <span className="block text-xs font-normal text-muted-foreground">{problem}</span>}
      </span>
    </Button>
  );
};
