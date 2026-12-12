import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownText } from "../../components/markdown-text";

const render = (text: string) => renderToStaticMarkup(<MarkdownText text={text} />);

test("raw HTML shows as text", () => {
  const html = render("<script>alert(1)</script> <img src=x onerror=alert(1)>");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;script&gt;");
});

test("a javascript: link loses its address", () => {
  expect(render("[x](javascript:alert(1))")).toContain('href=""');
});

test("links open in a new tab without a referrer", () => {
  expect(render("[docs](https://example.com)")).toContain('<a href="https://example.com" target="_blank" rel="noreferrer">docs</a>');
});

test("a code block has a frame with its language, and its code shows as text", () => {
  const html = render("```ts\nconst a = \"<b>\";\n```");
  expect(html).toMatch(/<div class="[^"]*border-b[^"]*">ts<\/div><pre tabindex="0"><code class="language-ts">/);
  expect(html).toContain("&lt;b&gt;");
  expect(render("```\nplain\n```")).not.toContain("border-b px-3");
});

test("tables, task lists and strikethrough are drawn", () => {
  expect(render("| A |\n| - |\n| 1 |")).toContain("<td>1</td>");
  // Both scroll sideways, so the keyboard can reach them.
  expect(render("| A |\n| - |\n| 1 |")).toContain('<table tabindex="0">');
  expect(render("- [x] done")).toContain('type="checkbox"');
  expect(render("~~gone~~")).toContain("<del>gone</del>");
});

test("a Markdown image shows as its words, and the browser never asks for it", () => {
  const html = render("![Shelf](/work/shelf.png) ![Elsewhere](https://example.com/a.png)");
  expect(html).toContain("Shelf Elsewhere");
  expect(html).not.toContain("<img");
});
