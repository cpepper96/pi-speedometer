# Speedometer

A live gauge of how fast your provider is really generating, beside every session. It uses the same measurement code as the [pi extension](https://github.com/cpepper96/pi-speedometer#readme), so hidden reasoning counts here too.

![Three speedometers: Sport, Vintage and Digital](https://raw.githubusercontent.com/cpepper96/pi-speedometer/main/docs/roam-gauges.png)

Open it from the line under the composer, the **+** menu of the side pane, or the command **Show speedometer**. Pick a style at the top of the pane; your browser remembers it.

- **Sport**: a black face with a red needle and a lit arc.
- **Vintage**: a cream face in a chrome ring, with an odometer that rolls with this response's tokens.
- **Digital**: an eighties dashboard with lit segments and big seven-segment numbers.

All three show the same data. The arrows on the rim are this model's best and average speed in the conversation. The lamps show hidden thinking, a stall, and an estimate. Until a response ends, its token count leaves out hidden thinking that the provider doesn't count live.

A `~` marks an estimate; on Digital, the **Est** lamp does. The live speed is one; when a response ends, a measured speed replaces it wherever the provider's data allows. [How speed is measured](https://github.com/cpepper96/pi-speedometer/blob/main/docs/metrics.md) explains the methods.

## Install

```bash
pi-roam plugin install npm:pi-speedometer
```

It needs Pi Roam 1.12 or later.

## It changes some requests

To get better data, the plugin adds a beta header to Anthropic requests that think, and `perf_metrics_in_response` to Fireworks requests in the OpenAI format. **This is on by default.** It never changes your prompts, messages or tools. If a provider refuses a request because of it, that request fails, the pane says so, and the plugin stops adding settings for that session.

The owner can turn it off at the bottom of the pane. The choice is the same one as the extension's `/speed extras`, saved in `~/.pi/pi-speedometer.json`.

## How it watches

Pi Roam has no plugin hook for a provider's stream events, and the partial answers it publishes are too coarse to time. So the plugin wraps the `streamSimple` function of the session's model providers and listens through the callbacks it already offers. A later version of Pi Roam could change that function. Then the gauge stops showing speeds, and your requests go out as before.

## Limits

- It does not ask OpenRouter for its own record of a response, as the extension does, because Pi Roam doesn't give plugins the key.
- Compactions and prompt cache refreshes are not measured.
- Each conversation keeps its last 50 responses: speeds, token counts, and model and provider names, never text.
- The first live speeds of a model in a session are rougher, until one response has shown how it counts tokens.
