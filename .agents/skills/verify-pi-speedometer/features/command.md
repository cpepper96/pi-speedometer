# The /speed command

## Sub-features

- `/speed`: recent turns and averages. `/speed csv`: export.
- `/speed record`: save stream timings, never text.
- `/speed extras on|off`: saved in `~/.pi/pi-speedometer.json`.

## How to get to it (user POV)

Type the command in pi's editor.

## Driving it with verify.mjs

`verify.mjs commands` records one reply, exports it, turns the extras off, and
reads the three files. It fails if the recording holds any text of the exchange.

## Gotchas

- Files go to `~/.pi`, which is the scenario's temporary home, and are deleted
  with it.
- The recording is written when a reply ends, not when recording stops.
