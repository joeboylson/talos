# lending-desk

A library's lending desk runs on shared computers. Rosa, the librarian, signs
in on the front desk and the back office, and someone copies the front desk's
cookie. At closing time Rosa signs out everywhere from the back office: every
computer, and the copy, is signed out at once. She signs in again on one
computer; later that session simply runs out.

It shows:

- **signing out everywhere** (`signOut`): the store's sign-out count goes up,
  which ends every older session, even a copied cookie, and the site is told
  (`onSignedOut`) so it can close what's open
- **a session's lifetime** (`sessionLifetimeMs`): past it, the cookie no
  longer counts
- **signing in again** after a sign-out works as before

```
make example EXAMPLE=lending-desk
```

## What's where

- `data/desk.json`: the librarian's GitHub account, the computers, and how
  long a session lasts (2 seconds here).
- `view.ts`: the pure part: what each screen says.
- `desk.ts`: the run (a fake GitHub and the desk's site from `../kit/`, one
  browser per computer). `main.ts`: reads the desk, runs it, keeps the run.
- `run/`: the last run: `output.txt`, and `screens.json` (every screen at each
  moment).
- `tests/`: free tests, in `make test`.
