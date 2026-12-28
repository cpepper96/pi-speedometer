# Hidden reasoning

## Sub-features

- A timer while the model thinks, with a live speed if the provider streams counts.
- A measured final speed when the provider says when thinking started.
- An estimate, marked `~`, when it only reports a token count at the end.

## How to get to it (user POV)

Use a reasoning model with thinking on and send a message. The footer shows
`thinking 3s` before the answer.

## Driving it with verify.mjs

`verify.mjs hidden-count-only hidden-with-start-signal anthropic-live-thinking`.
All think for 600 tokens and answer with 200. Each must end near 100. Counting
only the visible answer over the whole wait would show about 25.

## Gotchas

- Only `hidden-count-only` may show `~` on its final speed. A missing `~` there,
  or an extra one elsewhere, is a bug even when the number is right.
- Pi shows the thinking timer in the footer and its own "Working" line above it.
