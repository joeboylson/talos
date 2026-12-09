# team-chat-bots

Two teams share one small hub for their chat bots. On the design team, Mia
asks the weather bot about rain and Noah asks the standup bot who goes first;
each answer reaches only the one who asked. Noah also tries the ops team's
pager bot and is turned away. The pager bot then tries to answer Mia's
question with its id, and nothing reaches her. The standup bot gets stuck in a
loop and sends 50 messages at once; the hub passes on only its budget. Oli,
on ops, has a sign-in that runs out and is closed on the next keep-alive, and
the design team signing out closes Mia and Noah.

It shows:

- **remembered requests**: a question goes to its bot under the hub's own id
  (`rememberRequest`), and the answer goes back only to the member who asked
  (`takeRequest`), only from the bot that was asked
- **budgets**: a socket's messages past its budget are dropped before the
  program reads them
- **sign-in expiry and sign-out**: the keep-alive (`pingAll`) closes a member
  whose sign-in ran out, and `signOut` closes a whole team's

```
make example EXAMPLE=team-chat-bots
```

## What's where

- `data/teams.json`: the teams, their bots, the bots' replies, and the
  questions.
- `view.ts`: the pure part: who may ask which bot, and how a chat reads.
- `chat.ts`: the run (hub, bots, members). `main.ts`: reads the teams, runs
  it, keeps the run.
- `run/`: the last run: `output.txt`, and `chats.json` (what each member got).
- `tests/`: free tests, in `make test`.
