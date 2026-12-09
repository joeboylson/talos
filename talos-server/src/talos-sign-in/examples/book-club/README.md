# book-club

A book club keeps its reading list behind a GitHub sign-in, and only people
it invited may join. Ada and Grace are invited and join; Mallory isn't, and is
turned away. Then the club stops taking new members, and Ada still gets in
from another computer: people who've been here before always do.

It shows:

- **the GitHub round trip**: `startSignIn` sends the browser to GitHub with a
  state, GitHub sends it back, `finishSignIn` swaps the code for the account
  and sets the session cookie
- **who may join** (`mayJoin`): asked only for a sign-in seen for the first
  time, never for someone coming back
- **turned away**: the browser lands on `turnedAwayPath` with no session

```
make example EXAMPLE=book-club
```

## What's where

- `data/club.json`: the GitHub accounts, who's invited, the books, and the
  visits in order.
- `view.ts`: the pure part: who's invited, what the page says.
- `club.ts`: the run (a fake GitHub and the club's site from `../kit/`, one
  fresh browser per visit). `main.ts`: reads the club, runs it, keeps the run.
- `run/`: the last run: `output.txt`, and `members.json` (the sign-ins the
  club ended with).
- `tests/`: free tests, in `make test`.
