#!/bin/sh
# Stands in for Claude Code: takes the message, prints a recorded run's lines.
# A run that was stopped before its result then waits to be stopped again.
cat >/dev/null
cat "$WORKER_REPLAY_FROM"
grep -q '"type":"result"' "$WORKER_REPLAY_FROM" || exec sleep 600
