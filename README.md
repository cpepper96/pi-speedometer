# pi-speedometer

How fast is your provider really generating? This [pi](https://pi.dev) extension shows live and final tokens per second in the status line, and stays accurate when a provider hides its reasoning.

```txt
▁▁▂········· thinking 5s  ~500 tok  ~100.0 tok/s                            live, during hidden thinking
▁▁▂▃········ ~102.3 tok/s                                                   live, while text streams
▁▁▂▃········ 100.0 tok/s  ttft 6542ms  first output 532ms  total 8.6s       final
```

A `~` marks an estimate. A number without one was measured, or reported by the provider.

- **tok/s**: generation speed, hidden reasoning tokens included
- **ttft**: time to the first text or tool call you can see
- **first output**: time to the first generated token, shown when hidden thinking came before visible text
- **prefill**: prompt processing speed, shown only when the provider reports it
- **total**: the whole turn, tool runs included

Each response uses the best method its data allows, from the provider's own timings down to an estimate. [How speed is measured](docs/metrics.md) explains the methods and their limits.

## It changes some requests

To get better data, the extension adds a setting to some requests. **This is on by default.** It never changes your prompts, messages or tools.

| Provider | What it does | What you get |
| --- | --- | --- |
| Anthropic | Adds the `thinking-token-count-2026-05-13` [beta header](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/blocks) when thinking is on | Live speed during hidden thinking |
| Fireworks, on models pi calls through the OpenAI format | Adds [`perf_metrics_in_response`](https://docs.fireworks.ai/faq-new/models-inference/how-to-get-performance-metrics-for-streaming-responses) | The server's own timings |
| OpenRouter | Sends nothing extra with the request. Afterwards, [looks up](https://openrouter.ai/docs/api-reference/get-a-generation.md) the response by ID with your OpenRouter key | The host that served it and its generation time |

This applies only when pi talks to these providers directly, not through a proxy. The Anthropic and Fireworks settings need pi 1.6.1 or later. If a provider rejects one, that request fails, and the extension tells you and stops adding settings for the rest of the session.

To turn all of it off, run `/speed extras off`. The choice is saved in `~/.pi/pi-speedometer.json`. You still get a final speed without it.

## Commands

- `/speed`: recent turns and session averages, grouped by provider and model
- `/speed <n>`: show the last `n` turns
- `/speed clear`: reset history
- `/speed csv`: export history to `~/.pi`
- `/speed extras [on|off]`: show or change the request settings above
- `/speed record`: start or stop a recording

### Recordings

If a speed looks wrong, a recording shows why. `/speed record` saves the timing of every stream event to `~/.pi/pi-speedometer-recordings`. It keeps event types, times, text lengths, token counts, and provider and model names. It never saves text, tool names or tool arguments, so you can attach the file to an issue.

## Install

```bash
pi install npm:pi-speedometer
```

Or try it without installing:

```bash
pi -e npm:pi-speedometer
```

Works best on pi 1.6.1 or later. Older versions show no live thinking counts, and versions before 0.99.0 also lack server timings and give rougher estimates for some hidden reasoning.

## Pi Roam plugin

The same package is a [Pi Roam](https://pi.dev) plugin with a live gauge beside each session. Pick a style: Sport, Vintage or Digital.

![Three speedometers: Sport, Vintage and Digital](docs/roam-gauges.png)

```bash
pi-roam plugin install npm:pi-speedometer
```

[More about the plugin](roam/README.md), including what it changes in requests and what it can't measure.

## Development

`./dev` drops you into a [nono](https://nono.sh)-sandboxed shell with the toolchain (node 24, matching CI) provided by the nix flake:

```bash
./dev                    # interactive sandboxed shell — run pi, npm, etc. inside
./dev npm ci             # or run a one-off command sandboxed
./dev npm run typecheck
./dev npm test
```

The only host prerequisite is [nix](https://nixos.org/download). One-time setup — install the base sandbox profile pack (using the flake's own nono):

```bash
nix --extra-experimental-features 'nix-command flakes' develop -c nono pull always-further/pi
```

The sandbox profile lives in `.nono/pi-speedometer.json` and extends `always-further/pi`; project-specific grants go there.

### Pi Roam plugin

The plugin is in `roam/` and needs Node 26.15.1 or later to test:

```bash
npm run check:roam       # lint, and Pi Roam's own plugin check
npm run test:roam        # a real Pi Roam server with a fake provider of known speed
```

Set `CHROMIUM_BIN` to a Chrome or Chromium to also test the styles in a browser, and `SPEED_SHOTS` to a folder to keep the screenshots.

### Try it in real pi

`node .agents/skills/verify-pi-speedometer/scripts/verify.mjs` types into a real pi that is connected to a local provider running at exactly 100 tok/s, and checks what the footer shows. It needs tmux, but no API key. Coding agents can use it as the `verify-pi-speedometer` skill.

### Live speed test

`npm run test:live` checks the measurement against real providers. It streams a short answer from about 10 cheap OpenRouter models, times each one as the extension does, and compares the result with OpenRouter's own record of that response. It passes when the median difference is within 10%.

It needs an `OPENROUTER_API_KEY` environment variable and spends under 2 cents. In GitHub Actions it runs only when you start it: open the Actions tab, pick **Live speed test** and press **Run workflow**. That needs a repository secret with the same name.

## License

MIT
