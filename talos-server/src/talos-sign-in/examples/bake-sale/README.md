# bake-sale

A school bake sale keeps its order board online. Sam, the baker, signs in and
takes orders from the sale's page. A prank page tries two tricks on Sam's
browser: posting an order of 300 brownies with Sam's cookie, and slipping Sam
a sign-in link it started itself, to sign Sam in as the prankster. Both fail,
and the board holds only Sam's real orders.

It shows:

- **trusted requests** (`readTrustedPerson`): a change needs the session and
  a request from the site's own origin; reading only needs the session
  (`readPerson`)
- **the sign-in state**: a way back from GitHub that this browser didn't
  start is turned down, before GitHub is asked anything

```
make example EXAMPLE=bake-sale
```

## What's where

- `data/sale.json`: the GitHub accounts, the baker, the orders, the prank.
- `view.ts`: the pure part: adding an order, what the board says.
- `sale.ts`: the run (a fake GitHub and the sale's site from `../kit/`, the
  baker's and the prankster's browsers). `main.ts`: reads the sale, runs it,
  keeps the run.
- `run/`: the last run: `output.txt`, and `orders.json` (the board at the end).
- `tests/`: free tests, in `make test`.
