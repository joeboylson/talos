#!/bin/sh
# Stands in for Claude Code in the tests: FAKE_MODE says what it does, and
# what it was given goes to files starting with FAKE_OUT.
printf '%s\n' "$@" > "$FAKE_OUT.args"
case "$FAKE_MODE" in
  print)
    cat > "$FAKE_OUT.stdin"
    cat "$FAKE_LINES" ;;
  # Won't stop when asked, and leaves a child of its own.
  hang)
    trap '' TERM
    sleep 600 &
    echo $! > "$FAKE_OUT.child"
    cat >/dev/null
    sleep 600 ;;
  result-then-hang)
    cat >/dev/null
    echo '{"type":"result","is_error":false,"result":"done"}'
    exec sleep 600 ;;
  limit)
    cat >/dev/null
    echo '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","unifiedWindows":{"five_hour":{"utilization":1,"resetsAt":1800000000}}}}'
    exec sleep 600 ;;
  crash)
    cat >/dev/null
    echo 'something broke' >&2
    exit 1 ;;
  # A result too long to keep, between two lines that are read.
  long-line)
    cat >/dev/null
    echo '{"type":"result","is_error":false,"result":"before the long line"}'
    printf '{"type":"result","is_error":false,"result":"'
    head -c 5000000 /dev/zero | tr '\0' a
    printf '"}\n'
    echo '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"seven_day":{"utilization":0.5,"resetsAt":null}}}}' ;;
esac
