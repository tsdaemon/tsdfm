# ~7 s between a track going on air and hearing it

Filed 2026-09-05, measured and settled 2026-12-13.

## Where the seconds come from

The first version of this note blamed Cloudflare's buffering. Measured, that is wrong: the
same live bytes arrive through Cloudflare 0.01 s later than straight from Icecast.

| Source | Delay | Measured on |
|---|---|---|
| Cloudflare Tunnel and edge | 0.01 s | live stream, two runs |
| Icecast burst on connect (64 KB at 320 kbps) | 1.6 s | live stream |
| Chrome buffering before it starts | ~5 s | local copy, no Cloudflare |
| A network freeze longer than the buffer | adds seconds, for good | local copy |

Total in Chrome by bitrate: 320 kbps 6.9 s, 192 kbps 5.8 s, 128 kbps 8.5 s. The burst size
makes no difference. So an open port, a VPS or Tailscale Funnel would not help.

`audio.buffered` can't show any of this: it reads ~2.5 s when the sound is 7-11 s behind.
Lag has to be taken from the clock: time since connecting, plus the burst, minus `currentTime`.

## What was done

The page waits for the sound ("On-air timing" in `docs/architecture.md`); it changes within
about a second of it. The audio itself is left alone on purpose: no speeding up, no seeking.

## If the delay itself ever matters

A player with its own buffer (Media Source Extensions) could hold 2-3 s instead of 7, at the
price of more dropouts on a bad connection.
