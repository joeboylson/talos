#!/bin/sh
# Runs the real Claude Code and keeps a copy of what it prints, for a recording.
"$WORKER_REAL_COMMAND" "$@" | tee "$WORKER_RECORD_TO"
