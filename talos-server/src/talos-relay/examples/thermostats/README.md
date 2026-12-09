# thermostats

A family's thermostats (hall, bedroom, attic) and the neighbours' porch
thermostat all connect to one small hub. The family's phone sees its own
three, warms the hall to 21°, and is turned away from the neighbours'. Then
the attic's thermostat loses its connection and the hall's reconnects; the
phone still shows the attic's last reading, marked offline.

It shows:

- **reports and the device list**: each reading is kept as the thermostat's
  report (`keepReport`), and every home's phone gets one list built from it,
  sent at most every 50 ms however fast readings come
- **the last report kept while offline**: the attic stays on the list with
  its last reading
- **sending to a device by owner**: the phone's command goes to a thermostat
  (`sendToDevice`) only if it's in the same home (`deviceData`)
- **a newer connection replacing the older**: the hall's old connection is
  closed when its new one opens

```
make example EXAMPLE=thermostats
```

## What's where

- `data/homes.json`: the homes, their thermostats and readings.
- `view.ts`: the pure part: the list a phone is sent, how it reads, and who
  may set what.
- `homes.ts`: the run (hub, thermostats, phone). `main.ts`: reads the data,
  runs it, keeps the run.
- `run/`: the last run: `output.txt`, and `phone.json` (the phone's last list).
- `tests/`: free tests, in `make test`.
