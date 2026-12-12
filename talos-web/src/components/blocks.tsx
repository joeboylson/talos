import { cn } from "cn";

// Talos's three marks, as in its terminal's progress bars: ░ not started (or
// off), ▒ in progress, █ done (or ready). They're drawn, not typed, so they're
// sharp and line up in any font. A word always says the same thing, so they're
// hidden from screen readers.
// Each is an odd number of dots wide and tall, so it's the same both ways
// round. --dot is a dot's size: a bigger mark has bigger dots, not more.
export type BlockFill = "none" | "doing" | "done";
const BLOCK_FILLS: Record<BlockFill, string> = { none: "block-none", doing: "block-doing", done: "block-done" };

const MARK_SIZE = "h-[calc(var(--dot)*7)] w-[calc(var(--dot)*5)]";
const LOGO_MARK_SIZE = "h-[calc(var(--dot)*9)] w-[calc(var(--dot)*5)]";

export const Block = ({ fill, className }: { fill: BlockFill; className?: string }) => (
  <span aria-hidden className={cn("inline-block shrink-0", MARK_SIZE, BLOCK_FILLS[fill], className)} />
);

const ThreeBlocks = ({ className }: { className?: string }) => (
  <>
    <Block fill="none" className={className} />
    <Block fill="doing" className={className} />
    <Block fill="done" className={className} />
  </>
);

// Talos's logo: ░▒█.
export const Logo = ({ className }: { className?: string }) => (
  <span aria-hidden data-slot="logo" className={cn("inline-flex shrink-0", className)}>
    <ThreeBlocks className={LOGO_MARK_SIZE} />
  </span>
);

// ░▒█▒░ sliding back and forth behind a window three marks wide, so the
// logo bounces: ░▒█, ▒█▒, █▒░. Still, as the logo, with reduced motion.
// label: what's loading, unless something beside it says so. It's said as text
// too, since a screen reader announces a status's text, not its label.
const STRIP: BlockFill[] = ["none", "doing", "done", "doing", "none"];
export const Loading = ({ label, className }: { label?: string; className?: string }) => (
  <span {...(label ? { role: "status", "aria-label": label } : { "aria-hidden": true })} className={cn("inline-flex w-[calc(var(--dot)*15)] shrink-0 overflow-hidden", className)}>
    {label && <span className="sr-only">{label}</span>}
    <span className="block-loading flex shrink-0">
      {STRIP.map((fill, markIndex) => (
        <Block key={markIndex} fill={fill} />
      ))}
    </span>
  </span>
);
