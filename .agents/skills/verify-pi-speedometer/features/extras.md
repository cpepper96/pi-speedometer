# Speed extras

## Sub-features

- Anthropic: a beta header that asks for token counts during thinking.
- Fireworks: a field that asks for server timings.
- OpenRouter: a lookup after the reply for the host and generation time.
- Turning itself off when a provider rejects a setting.

## How to get to it (user POV)

On by default. `/speed extras off` turns them off and `/speed extras` explains them.

## Driving it with verify.mjs

`verify.mjs anthropic-rejects-setting fireworks-server-timing openrouter-lookup openrouter-hidden-reasoning`.
The local provider answers with counts or timings only if the setting arrived, so
the numbers prove that it was sent.

## Gotchas

- The settings apply only to the provider's own host. `redirect.mjs` keeps the
  real host names in pi and changes the address underneath.
- The OpenRouter lookup starts half a second after the reply. `/speed` shows the
  updated turn.
- With hidden reasoning OpenRouter's time is ignored on purpose. The host is
  still shown.
