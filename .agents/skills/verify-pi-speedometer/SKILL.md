---
name: verify-pi-speedometer
description: Prove a pi-speedometer change works by running the extension in real pi against a provider whose speed is known. Use after changing extensions/ or src/, before opening or updating a PR, or when asked to verify, check or try the speedometer.
---

# Verify pi-speedometer

Runs pi in a real terminal (tmux) with this checkout's extension, talks to it by
typing, and reads the footer. The provider is a local server that generates at
exactly 100 tok/s, so every number on screen has a right answer.

No API key is needed. Nothing leaves the machine: requests for Anthropic,
Fireworks and OpenRouter go to the local server and any other host is blocked.

## Launch

From the repository root, after `npm ci`:

```sh
node .agents/skills/verify-pi-speedometer/scripts/verify.mjs
```

This runs every scenario, in about 25 seconds, and exits 1 if one fails. To run
some of them, name them: `verify.mjs visible-text commands`. An unknown name
prints the list.

Each scenario starts its own pi, its own server on a free port, and its own
temporary home, so your pi settings and sessions are never touched.

## Doctor

```sh
node .agents/skills/verify-pi-speedometer/scripts/verify.mjs doctor
```

Prints the checkout, node, tmux and pi versions, or fails on the missing one.
Check that `repo` is the checkout you changed. `PI_BIN` selects another pi.

## Drive

Pick the scenarios for what you changed from [features/README.md](features/README.md).
For a new behavior, add a scenario to `SCENARIOS` in `scripts/verify.mjs`: type
as a user would with `pi.type`, wait for what the screen should show with
`pi.waitFor`, and compare the number with the provider's true speed using `near`.
If the behavior needs a new kind of stream, add a model to `scripts/provider.mjs`.

## Evidence

Every distinct screen of a run is saved in order to
`$TMPDIR/verify-pi-speedometer/<scenario>.txt` (`VERIFY_EVIDENCE` moves it).
Read the last screens of the scenarios you ran; a PASS says that the numbers were
right, not that the footer looks right. Quote the footer line when you report.

## Cleanup

Each run stops its own pi and server and deletes its temporary home, also when it
fails. The evidence stays. If a run was killed, look for `verify-pi-*` folders in
`$TMPDIR` and stop only the tmux server whose socket is inside one:
`tmux -S <folder>/tmux kill-server`.

## Helpers

- `scripts/verify.mjs`: starts pi, holds the scenarios, saves the evidence.
- `scripts/provider.mjs`: the 100 tok/s provider in all three API formats.
- `scripts/redirect.mjs`: loaded into pi, sends known hosts to the provider.

This proves the arithmetic and the plumbing. How close it is on real hosts is
measured by the manual "Live speed test" workflow, which costs money and is
started only by the maintainer.
