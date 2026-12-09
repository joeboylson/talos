# cli-login

`jot`, a notes tool for the terminal, logs in the way many command-line
tools do: it prints a code, Rosa opens the site in her browser and types it,
and `jot` keeps checking until she has. It sees it was Rosa, and keeps the
key it gets.

It shows:

- **the main call**: `pairDevice` with the hub's three calls (`start`,
  `check`, `collect`) passed in
- **showing the code** (`onCode`) and **waiting** (`onStillWaiting`, every
  `checkEveryMs`)
- **the owner's yes** (`confirmApprover`) before the key is collected

```
make example EXAMPLE=cli-login
```

## What's where

- `data/login.json`: the tool's name for this laptop, its owner, the service.
- `login.ts`: the run, against the kit's hub. `view.ts`: the pure part (what
  `jot` prints). `main.ts`: reads, runs, keeps the run.
- `run/`: the last run: `output.txt`.
- `tests/`: free tests, in `make test`.
