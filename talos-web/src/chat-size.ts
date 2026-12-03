// How big a session's page is drawn, as a scale, kept per browser.
export const CHAT_SIZES = [0.85, 1, 1.15, 1.3, 1.5] as const;
export const CHAT_SIZE_STORAGE_KEY = "talos-chat-size";
const NORMAL_SIZE = 1;

// Anything stored that isn't one of the sizes is the normal size.
export const parseChatSize = (stored: string | null): number => CHAT_SIZES.find((size) => String(size) === stored) ?? NORMAL_SIZE;

// The next size up (step 1) or down (step -1); at either end, the same one.
export const stepChatSize = (size: number, step: 1 | -1): number => {
  const at = CHAT_SIZES.findIndex((known) => known === size);
  return CHAT_SIZES[Math.max(0, Math.min(CHAT_SIZES.length - 1, at + step))] ?? NORMAL_SIZE;
};
