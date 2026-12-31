# How speed is measured

Speed is output tokens ÷ the time spent generating them, with hidden reasoning tokens included. The hard part is knowing when generation started. Each response uses the first method below that its data supports. `/speed` and the CSV export show which one was used.

| Method | When | How |
| --- | --- | --- |
| Server-reported (`server`) | The provider sends its own generation time | Output tokens ÷ that time. Network and queueing are excluded. |
| Measured (`streamed`) | Every token was visible | Tokens after the first chunk ÷ time from first chunk to last |
| Measured, hidden reasoning (`boundary`) | Reasoning was hidden, but the provider signalled when it began | All output tokens ÷ time from that signal to the last token |
| Estimated, hidden reasoning (`estimated`) | Reasoning was hidden with no usable start signal | Speed of the visible part, assumed to hold for the whole response |

The first chunk's tokens are left out of `streamed` and `estimated`, because they were generated before the clock could start.

## Checks

- **Too short.** A reply with under 50 timed tokens, or under 200 ms of streaming, gets no speed of its own and stays out of averages. The status line shows the session average instead. It says "arrived all at once" when there were enough tokens but the provider sent them together.
- **Late start signals.** If the hidden part would be over 5 times faster than the visible part, the signal came too late to trust, and the speed is estimated.
- **Summaries.** If thinking text is much shorter than the billed reasoning tokens, it is a summary, and its length and timing are ignored. Claude and Gemini thinking text is always treated as a summary.
- **Missing counts.** If far more tokens were billed than shown and no reasoning count was sent, the speed is estimated from the visible text.
- **Impossible server timings.** A server time longer than the whole request is ignored.
- **Cache warming.** Pi can send its own cache-refresh request while a long response streams. It is kept out of the measurement.
- **Failed attempts.** If an HTTP attempt failed before the response, `ttft` and `first output` are left out.
- **Aborted and failed responses** are not recorded.

## Server timings

| Provider | Fields |
| --- | --- |
| [Groq](https://github.com/groq/groq-python/blob/main/src/groq/types/completion_usage.py) | `usage.completion_time`, `prompt_time`, `queue_time` |
| [Cerebras](https://inference-docs.cerebras.ai/api-reference/chat-completions.md) | `time_info.completion_time`, `prompt_time`, `queue_time` |
| [SambaNova](https://docs.nvidia.com/aiperf/latest/reference/vendor-usage-field-reference) | `usage.completion_tokens_after_first_per_sec` |
| [Fireworks](https://docs.fireworks.ai/api-reference/post-chatcompletions) | `perf_metrics`: `server-processing-time` − `server-time-to-first-token` |
| [vLLM](https://docs.vllm.ai/en/v0.35.0/features/per_request_metrics/) | `metrics.generation_time_ms`, with `--enable-per-request-metrics` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | `timings.predicted_ms`, `prompt_ms` |
| [OpenRouter](https://openrouter.ai/docs/api-reference/get-a-generation.md) | `generation_time` − `latency`, looked up after the response. Skipped when reasoning was hidden, because the docs do not say whether `latency` covers it. |

These come from provider documentation. They apply to OpenAI-compatible endpoints, so Fireworks models that pi calls through the Anthropic format use another method. The CSV export keeps the client's own measurement beside the server's, so the two can be compared.

## Start times

The clock starts when pi sends the request, so time spent in other extensions is not blamed on the provider. The wait before the first token includes network, queueing and prompt processing, which a client cannot separate. That is why `prefill` appears only when the server reports it.

## Live speed

Live speed is always an estimate, because most providers send exact counts only at the end. It covers the last 2 seconds, and says so when output stalls. Characters are converted to tokens with a ratio that is corrected after each response, separately for each provider, model and kind of text.

The Pi Roam gauge smooths this further, because providers often hold text back and release it at once. It covers the last 3 seconds, spreads released text over the wait before it, starts from the model's average speed in the conversation, and eases towards each new value.

During hidden thinking, the line shows elapsed time. It adds tokens and speed only when the provider streams a running count, as Anthropic does with its beta header. On Anthropic models other than Opus 5.6 and Sonnet 5.6, counts are not sent while thinking summaries are on, which is pi's default.

## Limits

- If a provider hides reasoning and sends neither a count nor a start signal, the true speed cannot be recovered. The visible part's speed is shown as an estimate.
- `estimated` is wrong when a model thinks and writes at different speeds, which speculative decoding can cause.
- `boundary` depends on when the provider sends its start signal. If it comes before generation begins, speed reads low.

## Gauge and history

The gauge has 12 cells on a linear scale from 0 to 300 tok/s. It follows the live speed, then settles on the final one.

History holds up to 1,000 responses for the current session. Averages are grouped by provider, model and, on OpenRouter, host. They divide total tokens by total time, so long responses count for more.
