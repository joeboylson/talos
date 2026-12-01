# UI rules

For `talos-web` and anything else people look at.

- **Let the UI speak for itself.** If a screen needs words to explain it, fix
  the screen, not the words.
- **As little text as possible.** Data is welcome: names, statuses, numbers.
  Everything else earns its place. No subtitles, descriptions or help text
  under titles, cards, dialogs or settings: a label, the thing itself, and
  nothing more. Short feedback is fine ("No machines", an error).
- **Icons over words.** If an icon can say it, use the icon alone: buttons,
  actions, toggles. Every icon-only control gets a tooltip and an
  `aria-label` with its name (use `IconButton`). Keep text only where an icon
  can't carry it, and then keep it to a word or two.
- **Everything earns its place on the screen.** Before adding or moving
  something, go through the questions in the `ui-review` skill
  ([SKILL.md](../.claude/skills/ui-review/SKILL.md)): does it need to be here,
  or in a menu, popover or dialog? Does it work on a phone? Does it make sense
  without words? What's less used goes in a `⋯` menu, with names
  (`ActionMenu`).
- **Never cut short what someone approves.** If it can't all be shown, it
  can't be allowed. Show all of it, with Allow after it, and where it would
  happen, with words on the buttons. Anything that can't be undone asks first.
- **shadcn's parts, in Slag's shapes.** Use shadcn components as they come
  (new-york), and add them with `bunx shadcn@4.23.0 add <name>` in
  `talos-web/`. Their sizes and corners come from Slag, and so
  do light mode's colors: `src/styles/slag.css` has its values, and
  `globals.css` gives them to shadcn. **Dark mode doesn't use Slag's colors.**
  It's neutral (near-black, white and grays), and only a state has a color. Text is Geist, hosted by Talos, since the page loads nothing from
  anywhere else.
  - Thin lines and space separate things, not boxes or shadows. Lists are
    `Section` and `Row`, and a page is a `PageBody` (all in `row-list.tsx`).
  - Five text sizes and two weights. What's read is 17px; labels and buttons
    are 13px.
  - The accent (`brand`) only shows where you are, the focus, and the main
    button on hover. States have their own colors (`success`, `warning`,
    `info`, `destructive`), always with a word.
  - Talos's own spacing is a Slag size, written `gap-(--slag-space-5)`.
    Anything tapped on a phone is 44px instead.
  - A session's page is one 610px column.
- **Three marks, and no others.** ░ is not started (or offline), ▒ is in
  progress, and █ is done (or ready). Together, ░▒█ is the logo. Draw them
  with `Block`, `Logo` and `Loading` (`blocks.tsx`); never type them, or add
  other text art. They're only for states, progress, loading and empty pages,
  and a word always says the same thing. Chat, buttons and menus stay plain.
- **One thing moves at a time.** Loading is `Loading`, the logo with its marks
  moving along, never a spinner or a pulse. If two things are loading, the
  less important one holds still: a message that's waiting only has a ░ edge.
- **Tags are monospace capitals** (`tag`): short states, counts and group
  names. Never a name in a list, a path, a button or anything someone wrote.
- **The main pages are always in view.** Phones have the bottom bar, and wider
  screens have the sidebar. Only an open session hides the bar.
- **Never edit `src/components/ui/`.** The shadcn CLI may overwrite it. To
  change a component, make a new one in `src/components/` that wraps the
  shadcn one (like `IconButton` wraps `Button` and `Tooltip`).
- **Light and dark.** Everything works in both; use the theme colors
  (`bg-muted`, `text-muted-foreground`, `bg-success`), never fixed ones.
- **Retake the screenshots.** After any change to the page, run
  `make screenshots`. It retakes every screen into `docs/screenshots/` under
  the same names, so the folder always shows the page as it is now. A new
  screen gets a new entry in `dev/screenshots/take-screenshots.ts`.
