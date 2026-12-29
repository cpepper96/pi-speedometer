# Live and final speed

## Sub-features

- A live speed, marked `~`, while the reply streams.
- The final speed, ttft and total time when it ends.
- The provider's own timing instead of ours when it sends one.

## How to get to it (user POV)

Send any message. The speed is in pi's footer, under the model name.

## Driving it with verify.mjs

`verify.mjs visible-text fireworks-server-timing`. The first expects 100.0 with
no `~`, then a live speed near 100 on the second reply. The second expects 125,
which only the server's timing says; the stream itself runs at 100.

## Gotchas

- The live speed of a model's first reply can be off (about 125 here), because
  its characters per token aren't known yet. Judge it on the second reply.
- Pi joins repeated spaces in the footer, so match ` +`, not two spaces.
- Replies under 50 tokens or 200 ms show no speed by design.
