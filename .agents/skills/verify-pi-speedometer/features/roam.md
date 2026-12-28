# Pi Roam plugin

## Sub-features

- A small speed readout in the session, which opens the gauge pane.
- Three styles: sport, vintage, digital.
- Live needle, thinking and stalled states, and the session's earlier replies.

## How to get to it (user POV)

Install the plugin in Pi Roam, open a session, send a message, and select the
speed readout. Pick a style at the top of the pane.

## Driving it with the plugin's browser test

`verify.mjs` drives pi's terminal only. The plugin has its own harness, which
starts a real Pi Roam server with a provider of known speed and clicks through
the page. It needs Node 26.15.1 or later:

```sh
mkdir -p /tmp/speed-shots
CHROMIUM_BIN=<path to Chrome or Chromium> SPEED_SHOTS=/tmp/speed-shots npm run test:roam
```

Look at the pictures in `SPEED_SHOTS`: the test proves the finished reading and
that the pane fits a phone, not that a gauge looks right.

## Gotchas

- Without `CHROMIUM_BIN` the browser part is skipped and the run still passes.
- A session's worker stops when idle, so what it learned must come back from disk.
- One provider per API in the test world: a model with another API changes the
  provider's address, and Pi Roam then forgets its key.
