import { cn } from "cn";
import { isValidElement, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Claude writes Markdown, and people can. Raw HTML in it shows as text, never
// as page code.
const MARKDOWN_STYLES = [
  "text-base leading-relaxed break-words",
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5",
  "[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-semibold",
  "[&_a]:underline [&_a]:underline-offset-2",
  "[&_h4]:mt-3 [&_h4]:mb-1 [&_h4]:font-semibold [&_hr]:my-4",
  // Not bg-muted, which wouldn't show in a person's bubble.
  "[&_code]:rounded [&_code]:bg-foreground/5 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]",
  "[&_pre]:overflow-x-auto [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_.task-list-item]:list-none [&_.task-list-item>input]:mr-2 [&_.contains-task-list]:pl-1",
  "[&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_table]:my-2 [&_table]:block [&_table]:overflow-x-auto [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_td]:border [&_td]:px-2 [&_td]:py-1",
].join(" ");

// A framed block, under its language if it has one ("language-ts" on its code).
// Code blocks and tables scroll sideways, so they take the focus: Safari and
// Firefox don't let the keyboard reach a scroll area otherwise.
const CodeBlock = ({ children }: { children?: ReactNode }) => {
  const className = isValidElement<{ className?: string }>(children) ? children.props.className : undefined;
  const language = /language-(\S+)/.exec(className ?? "")?.[1];
  return (
    <div className="my-2 overflow-hidden rounded-md border bg-foreground/5">
      {language && <div className="truncate border-b px-3 py-1 font-mono text-xs text-muted-foreground">{language}</div>}
      <pre tabIndex={0}>{children}</pre>
    </div>
  );
};

// keepLineBreaks: for what a person typed, where a new line means one.
export const MarkdownText = ({ text, keepLineBreaks = false }: { text: string; keepLineBreaks?: boolean }) => (
  <div className={cn(MARKDOWN_STYLES, keepLineBreaks && "[&_p]:whitespace-pre-wrap")}>
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        table: ({ node: _node, ...tableProps }) => <table {...tableProps} tabIndex={0} />,
        // The page can't load these, so it doesn't try: a session shows an image
        // with its own tool (see ChatImage).
        img: ({ alt }) => <>{alt}</>,
        a: ({ node: _node, ...linkProps }) => <a {...linkProps} target="_blank" rel="noreferrer" />,
      }}
    >
      {text}
    </Markdown>
  </div>
);
