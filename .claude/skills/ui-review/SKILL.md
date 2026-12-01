---
name: ui-review
description: >
  UX and UI review of what people see: what belongs on a screen and what goes
  in a menu, whether it's clear without words, how it works on a phone, what
  stands out, whether risky actions are safe, and whether it's built well. Use
  for "review the UI", "this screen is messy", "clean up the page", "how does
  this look on mobile", "where should this go", before adding anything to a
  screen, /ui-review. Can review one area: /ui-review phone.
---

# UI review

One review made from several sources, so their advice doesn't pull in
different directions. Talos's own rules ([UI_RULES.md](../../../docs/UI_RULES.md))
come first, except that nothing here may make a risky action less clear.

## 1. Look before judging

Code doesn't show what a screen looks like, so judge what's drawn.

1. Say in one line who the screen is for and the main thing they do on it.
2. Run `make screenshots` and look at each screen at phone size (390 wide) and
   on a desktop, in light and dark. If a main screen has no phone screenshot,
   add one.
3. Look at the hard cases: none, many, the longest names, offline, loading, an
   error, and everything waiting on the person at once.
4. At phone size, measure what eyes miss: anything past the edge, sideways
   scrolling, and controls under 44 by 44 pixels.

## 2. Ask about every element

Go through each control, label, number and icon:

1. **Does it need to exist?** Is it shown somewhere else, or does nobody use it?
2. **Does it need to be here?** Use the table below.
3. **Does it make sense without words?** Hide its label. Would someone new
   know what it does? If not, show a word.
4. **How does it work on a phone?** Can a thumb reach it and tap it, without
   hover or sideways scrolling?
5. **What if it's tapped by mistake?**

| What it is | Where it goes |
|---|---|
| Needed now: the state, what waits on the person, stopping something that's running | Always on the screen, never in a menu |
| The main action | On the screen, and the one that stands out |
| Used most visits | On the screen |
| Matters only sometimes (a loop that's running) | On the screen while it matters, otherwise in a menu |
| Used now and then | In a `⋯` menu, with its name |
| Set once (the theme) | In settings or the account menu |
| A small choice about something in view | In a popover beside it |
| A form, or a question that has to be answered before going on | In a dialog |
| Long, or has several steps | On a page of its own |

Go by how often and how urgently it's used, not by how tidy it looks. Nobody
tracks that here, so ask, or say it's a guess. **Hiding things has a cost:**
people find and use them less. Never put something more than two steps away,
and don't offer two ways to the same place side by side.

## 3. Areas

Review them all, or only the one asked for.

### placement: what goes where
- Is there one clear main action? Around four choices at once is plenty. That's
  a sign to look closer, not a limit.
- Is anything shown twice, or two buttons that do the same thing?
- Does each menu's name or place say what's in it?
- Can main pages be reached without opening a menu? With four or fewer, keep
  them in view, on phones too.
- Use a dialog only if it's worth interrupting for. Show an error next to what
  caused it.

### clarity: words and icons
- An icon alone has to be one nearly everyone knows, or repeat a pattern the
  person sees all the time here. Even then, a visible word is safer.
- Hover names don't count: a phone has no hover.
- Use a word or two where a wrong guess costs something: allowing, deleting,
  stopping. Give menu items their names.
- Use the person's words, not the system's. Use the same word and icon for the
  same thing everywhere ([GLOSSARY.md](../../../docs/GLOSSARY.md)).
- Never show meaning by color alone.

### phone
- Plan it for a phone instead of shrinking the desktop. A wide table becomes a
  list: the name and state first, then details.
- No sideways scrolling, except inside code or a wide table in a message.
- Controls are at least 44 by 44 pixels, with space between ones that do
  opposite things. What's used most is near the thumb.
- A dialog or popover still fits with the keyboard open. Nothing sits under a
  notch, and opening a page doesn't open the keyboard.

### attention: what stands out
- Squint: is what matters most still the first thing seen?
- Whatever needs the person stands out from what's only information.
- Group with space and alignment before adding lines, boxes or shades. No
  boxes inside boxes.
- Does the same kind of thing look and line up the same way on every screen?

### safety: states and mistakes
- Whatever someone approves is shown **whole**, with where it happens. Never
  cut it short.
- Something that can't be undone asks first, names what it affects, and isn't
  right next to a common action. If it can be undone, let them undo it instead.
- Every action shows that it worked, is running or failed. An error says what
  to do next.
- Loading, empty, offline and failed each look different, and typed text
  survives them.
- There's always a way back.

### build: how it's made
- Links go places and buttons do things, so opening in a new tab works.
- Every control has a name for screen readers, works with a keyboard and
  visibly shows focus. A closed menu or dialog gives the focus back.
- Long text wraps, or is cut only where nothing important is lost.
- Motion respects reduced-motion settings. Dark mode, zoom and pasting work.

## 4. Report

Start with one sentence on how well the screen does its main job. Then list
what you found, worst first:

- **Fix now:** unsafe, misleading, or stops someone doing the main thing.
- **Fix soon:** slows people down on a main screen.
- **Nice to have:** polish.

Give each one its screen and size, what's wrong (a screenshot or measurement,
not taste), the question or area it fails, its source, and the smallest fix.
Say which parts are guesses. Then list what to **leave alone** and why, so a
cleanup doesn't remove something useful. If nothing is wrong, say so.

## 5. If asked to make changes

- Fix the worst first. Changing how people get around the site is the
  person's decision: recommend it and wait.
- Add a browser check that fails on the old screen for each problem that can
  be measured.
- Take the same screenshots again, look at them, and show before and after.

## Sources

Our own words, with Talos's choices added. When sources disagree, research on
real people comes first, then published guidelines, then design skills.

- **Nielsen Norman Group** (placement, clarity, safety):
  [showing less at first](https://www.nngroup.com/articles/progressive-disclosure/),
  [ten usability rules](https://www.nngroup.com/articles/ten-usability-heuristics/),
  [icons](https://www.nngroup.com/articles/icon-usability/),
  [dialogs](https://www.nngroup.com/articles/modal-nonmodal-dialog/) and
  [hidden menus](https://www.nngroup.com/articles/hamburger-menus/) (a 2016
  study of website menus, so it's only a guide for app toolbars).
- **[Impeccable](https://github.com/pbakaus/impeccable)** (Apache 2.0; placement,
  phone, attention): its distill, adapt and critique guides, including 44-pixel
  controls and the check for too many choices.
- **[Vercel's Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)**
  (MIT; build, safety). Read its current rules for a full code check.
- **[Superdesign's review of design skills](https://superdesign.dev/blog/design-skills-reviewed)**
  (how to review): judge the drawn screen, not just the code. Its author works
  on Superdesign, which sells a design tool, and it doesn't cover Impeccable.
- **[Most-starred design skills](https://www.fadeadeniyi.com/guide/top-10-claude-design-skills)**
  (which skills to look at): only shows what's popular. It says not to install
  them all, which is why this is one skill.
