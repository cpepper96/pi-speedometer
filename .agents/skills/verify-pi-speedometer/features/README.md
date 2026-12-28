# Features

| Feature | Scenarios | Verify after changing |
| --- | --- | --- |
| [Live and final speed](speed.md) | `visible-text`, `fireworks-server-timing` | `measure.ts`, `live.ts`, `signals.ts`, `format.ts` |
| [Hidden reasoning](hidden-reasoning.md) | `hidden-count-only`, `hidden-with-start-signal`, `anthropic-live-thinking` | `measure.ts`, `live.ts`, `signals.ts` |
| [Speed extras](extras.md) | `anthropic-rejects-setting`, `fireworks-server-timing`, `openrouter-lookup`, `openrouter-hidden-reasoning` | `extras.ts`, the request hooks |
| [The /speed command](command.md) | `commands` | the command, `recorder.ts`, `formatCsv` |
| [Pi Roam plugin](roam.md) | its own browser test | `roam/`, and `live.ts` or `measure.ts` |
