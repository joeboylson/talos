import { expect, test } from "bun:test";
import { SessionEntryView } from "../../components/session-entry";

// A new message would otherwise draw every entry of the conversation again.
test("an entry is drawn again only when it changes", () => {
  expect(SessionEntryView).toHaveProperty("$$typeof", Symbol.for("react.memo"));
});
