# Benchmarks: a streaming turn, treflex against stock

Measured 2026-12-29 on `feat/timeline-virtualization` at `c095577a35d`. The script is in [`bench/stream`](../bench/stream/README.md), and the raw runs are [`2026-12-29-typing.json`](../bench/stream/data/2026-12-29-typing.json) and [`2026-12-29-no-typing.json`](../bench/stream/data/2026-12-29-no-typing.json). The no-typing runs are from earlier the same day, at `29c23afdfb0`, and don't include the lighter timeline.

"Treflex, lighter" is treflex with Settings → Labs → "Lighter long threads" on, which draws only the responses near the view. That's the default. "Treflex" has it off.

These replace the figures of 2026-11-22. The timeline's scroller has since become bottom-anchored (`column-reverse`), and the old script took `scrollTop` 0 for its top, so on the long thread it no longer reached treflex's "Load earlier". Two more things changed in the script: dropped frames are counted against the display's refresh interval, where a run's own median interval let a slow run hide its drops, and each run now scrolls through the thread before the turn. Both clients, Chrome and the thread have changed too, so don't compare the two dates row by row.

## Reading

**On a short thread treflex is lighter than stock on every measure of the stream, and the switch makes no difference.** Stock spends nearly twice the scripting and total main-thread time. At 4× throttle it drops 331 frames against about 113, and the p95 from keydown to the next frame is 297 ms against about 70 ms.

**On a long thread with its history paged in, the lighter timeline removes most of what treflex loses to stock.** By default treflex keeps every row it has shown mounted, about 2,000 against stock's 15. The lighter timeline keeps 30.

- **Memory.** 84 MB of JS heap, against 316 MB by default and 73 MB in stock.
- **Scrolling.** Over the same 60,000 px up and back it drops 1% of frames unthrottled, against 60% by default and 23% in stock. At 4× it drops 85%, level with stock's 82%, against 95% by default. It takes 14 s there, against 39 s by default and 10 s in stock.
- **The start of a turn.** Long tasks total 90 ms, against 588 ms by default and 58 ms in stock, and the worst keystroke waits 31 ms, against 420 ms and 72 ms. At 4× the worst keystroke is 397 ms, against 2.6 s and 723 ms.

Stock is still ahead at 4× on the time the scroll takes and its longest frame (135 ms against 183 ms), though the ranges overlap.

Scrolling varies most between runs and between sessions: earlier the same day, stock dropped 12% unthrottled and 85% at 4×. Compare clients within one run of the script, not across runs.

## Setup

- **Machine:** Tam's Windows 11 desktop, 16 logical cores, with no tests or builds of this work running. Chrome 159, headless, driven over CDP by Playwright (`playwright-core` 1.64.1), viewport 1400×900. Headless Chrome paints at the display's refresh rate, 6–7 ms a frame here.
- **Server:** this worktree's server from source, on its own state in the worktree's `.t3`, with the `Replay (dev)` provider. It runs without `node --watch`, which restarts it mid-run (see `issues.md`, "reading `packages/` restarts the dev server").
- **Clients:** production builds of both, each served by `vp preview` proxying to that server.
- **Turns:** Replay's `showcase` scenario: a thought, a three-step plan updated four times, a read, an edit with a diff, a command with output, and a markdown reply with a code block and a table. About 7.5 s per turn, 10 turn items. Each measured turn is sent with `t3 thread send` from the CLI, so both clients receive the identical stream and the send path isn't measured.
- **Scenarios:**
  - _Short:_ a new thread per run with one finished showcase turn, then the measured turn.
  - _Long:_ one thread seeded with 300 showcase turns, which gains a turn per run. Each run pages in the whole history with the client's own "Load earlier", returns to the end, then streams the measured turn.
- **Each run:** a fresh browser context, paired with a new one-time credential, service workers blocked. Once the page is quiet the CPU throttle is applied and the thread is scrolled with 50 wheel steps up and 50 back. Then the composer is focused, garbage is collected, the heap is read and the turn is sent, with a character typed every 200 ms until it finishes. The window ends once the DOM has been still for 1 s.
- **Repetition:** 5 runs per client per scenario and throttle, alternating which client goes first. The no-typing check is 3 runs each.

### Metrics

| Metric                          | Source                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Scripting, layout, style, tasks | CDP `Performance.getMetrics` deltas over the window, in wall-clock ticks, so throttling counts                           |
| Long tasks                      | `longtask` entries (over 50 ms): count and total duration                                                                |
| Long-frame blocking             | Total `blockingDuration` of `long-animation-frame` entries                                                               |
| Dropped frames                  | From `requestAnimationFrame` intervals: the refreshes each one skipped, at the interval measured while the page was idle |
| Dropped frames (%)              | Those, as a share of the refreshes in the time the scroll took                                                           |
| Key to frame                    | Per keydown, from the event's timestamp to the task after the next animation frame: when the keystroke can be on screen  |
| JS heap                         | `Runtime.getHeapUsage` after a forced garbage collection                                                                 |

## Not like for like

- **What a running turn shows.** Treflex folds the running response's work, showing only its replies, with the plan and current step in one line above the composer. Stock renders the live work rows, thinking and the plan in the timeline.
- **History paging.** Stock loads a page per click. Treflex loads pages until it reaches a user-authored turn, which for CLI-sent turns is most of the thread.
- **Sidebar.** Treflex shows a per-second elapsed timer for a working thread; stock doesn't.

## Results with typing

Medians, with the min–max of the runs in brackets.

### Short thread, no throttling

| Metric                     | Stock            | Treflex          | Treflex, lighter |
| -------------------------- | ---------------- | ---------------- | ---------------- |
| Scripting (ms)             | 323 (277–385)    | 182 (151–213)    | 166 (154–208)    |
| Layout (ms)                | 21 (19–26)       | 16 (14–19)       | 15 (14–18)       |
| Style recalc (ms)          | 100 (74–142)     | 19 (15–22)       | 18 (17–21)       |
| All main-thread tasks (ms) | 941 (792–1288)   | 516 (394–623)    | 460 (398–625)    |
| Dropped frames             | 15 (12–48)       | 4 (3–7)          | 5 (4–6)          |
| Key to frame p50 (ms)      | 7.7 (7.1–8.3)    | 7.1 (6.2–7.8)    | 6.9 (6.1–7.4)    |
| Key to frame p95 (ms)      | 15.1 (13.9–21.7) | 9.7 (9.5–12.6)   | 9.1 (8.2–10.0)   |
| Key to frame max (ms)      | 24.7 (15.8–31.9) | 12.0 (10.6–32.7) | 10.4 (9.2–13.9)  |
| JS heap before (MB)        | 61.3 (59.7–63.2) | 39.7 (38.9–40.4) | 39.8 (39.0–40.5) |
| JS heap after (MB)         | 66.1 (64.3–67.8) | 42.5 (41.7–43.3) | 42.6 (41.8–43.4) |
| DOM nodes after            | 5147 (4632–5640) | 2280 (2124–2436) | 2295 (2139–2451) |
| Load to quiet (ms)         | 2958 (2862–3225) | 2310 (2273–2370) | 2377 (2271–2888) |

No client had a long task.

### Short thread, 4× throttle

| Metric                     | Stock                | Treflex            | Treflex, lighter   |
| -------------------------- | -------------------- | ------------------ | ------------------ |
| Scripting (ms)             | 1657 (1545–3011)     | 851 (698–1490)     | 840 (790–1201)     |
| Layout (ms)                | 106 (102–182)        | 75 (61–131)        | 72 (65–99)         |
| Style recalc (ms)          | 387 (353–583)        | 75 (68–152)        | 72 (65–103)        |
| All main-thread tasks (ms) | 3829 (3527–6202)     | 2039 (1556–3535)   | 2096 (1772–3048)   |
| Long tasks (count)         | 8 (7–21)             | 4 (4–8)            | 4 (3–7)            |
| Long tasks (total ms)      | 683 (601–2204)       | 304 (286–827)      | 318 (256–613)      |
| Long-frame blocking (ms)   | 401 (326–1374)       | 130 (115–479)      | 141 (108–304)      |
| Dropped frames             | 331 (273–726)        | 115 (82–279)       | 111 (83–205)       |
| Key to frame p50 (ms)      | 24.4 (24.1–65.1)     | 15.3 (12.8–27.4)   | 15.0 (14.2–19.1)   |
| Key to frame p95 (ms)      | 297.1 (111.4–982.2)  | 72.3 (50.4–103.3)  | 69.1 (54.5–75.2)   |
| Key to frame max (ms)      | 472.3 (381.9–1006.2) | 112.8 (73.7–142.4) | 105.1 (84.9–158.1) |
| JS heap before (MB)        | 60.7 (59.3–61.5)     | 39.9 (39.1–40.6)   | 40.0 (39.2–40.8)   |
| JS heap after (MB)         | 66.5 (64.6–67.0)     | 42.7 (41.9–43.5)   | 42.8 (42.0–43.6)   |
| Load to quiet (ms)         | 2932 (2863–3219)     | 2268 (2208–2510)   | 2306 (2266–2596)   |

The thread is too short for its scroll to say much: treflex dropped under 1% of frames either way, and stock 2% at 4×.

### Long thread, all history paged in, no throttling

| Metric                            | Stock               | Treflex             | Treflex, lighter    |
| --------------------------------- | ------------------- | ------------------- | ------------------- |
| Scripting (ms)                    | 772 (646–984)       | 905 (737–980)       | 531 (350–612)       |
| Layout (ms)                       | 26 (21–29)          | 15 (14–18)          | 16 (16–19)          |
| Style recalc (ms)                 | 125 (87–139)        | 10 (9–12)           | 8 (7–10)            |
| All main-thread tasks (ms)        | 1694 (1267–2050)    | 1384 (1163–1678)    | 1080 (777–1198)     |
| Long tasks (count)                | 1 (0–2)             | 1 (1–3)             | 1 (1–4)             |
| Long tasks (total ms)             | 58 (0–125)          | 588 (459–601)       | 90 (58–306)         |
| Long-frame blocking (ms)          | 10 (0–31)           | 442 (411–554)       | 43 (10–112)         |
| Dropped frames                    | 91 (55–124)         | 131 (94–142)        | 58 (29–81)          |
| Key to frame p50 (ms)             | 8.2 (7.9–8.6)       | 7.0 (6.7–8.0)       | 6.9 (6.3–7.6)       |
| Key to frame p95 (ms)             | 40.7 (21.2–71.5)    | 46.8 (11.3–53.0)    | 13.4 (10.6–23.2)    |
| Key to frame max (ms)             | 71.5 (28.0–89.7)    | 420.2 (303.4–571.9) | 30.7 (16.8–76.4)    |
| JS heap before (MB)               | 73.2 (71.9–76.0)    | 316.1 (307.0–324.8) | 83.8 (82.0–85.5)    |
| JS heap after (MB)                | 76.2 (74.0–80.2)    | 84.5 (83.6–86.8)    | 83.1 (81.8–84.7)    |
| Timeline rows drawn before        | 15 (13–15)          | 2015 (1955–2075)    | 30 (30–30)          |
| DOM nodes before                  | 5986 (5502–6366)    | 54202 (52498–55906) | 3371 (3214–3539)    |
| DOM nodes after                   | 5518 (5034–6116)    | 3228 (3083–3384)    | 2846 (2701–3002)    |
| Scrolling: distance each way (px) | 59277 (58938–60202) | 60000 (60000–60000) | 60000 (60000–60000) |
| Scrolling: time taken (ms)        | 6221 (6206–6265)    | 7950 (7254–9386)    | 6530 (6383–6729)    |
| Scrolling: dropped frames         | 239 (97–335)        | 712 (693–1181)      | 10 (7–52)           |
| Scrolling: dropped frames (%)     | 23 (10–32)          | 60 (56–74)          | 1 (1–5)             |
| Scrolling: longest frame (ms)     | 29.6 (14.6–41.3)    | 64.8 (47.2–88.4)    | 23.6 (11.9–29.5)    |
| Scrolling: long tasks (total ms)  | 0 (0–0)             | 279 (55–5290)       | 0 (0–0)             |
| Scrolling: main-thread tasks (ms) | 3335 (2309–3934)    | 6999 (6108–8851)    | 2611 (2421–3248)    |
| Load to quiet (ms)                | 2949 (2905–3369)    | 2510 (2263–2628)    | 2343 (2280–2443)    |
| Paging in all history (ms)        | 9000 (8811–9812)    | 11754 (9901–13058)  | 7327 (6369–7998)    |

### Long thread, all history paged in, 4× throttle

| Metric                            | Stock               | Treflex                | Treflex, lighter    |
| --------------------------------- | ------------------- | ---------------------- | ------------------- |
| Scripting (ms)                    | 3241 (2709–4343)    | 4637 (3272–5321)       | 2534 (1898–3792)    |
| Layout (ms)                       | 93 (77–105)         | 51 (45–65)             | 85 (74–125)         |
| Style recalc (ms)                 | 285 (246–345)       | 55 (40–62)             | 38 (32–59)          |
| All main-thread tasks (ms)        | 5207 (4315–6392)    | 6624 (4472–7057)       | 4825 (3638–6905)    |
| Long tasks (count)                | 29 (24–34)          | 12 (11–16)             | 17 (14–21)          |
| Long tasks (total ms)             | 2693 (2025–3890)    | 5197 (3396–5689)       | 2550 (1700–4559)    |
| Long-frame blocking (ms)          | 1397 (927–2434)     | 4461 (2887–5012)       | 1770 (1048–3646)    |
| Dropped frames                    | 664 (451–836)       | 965 (546–1051)         | 550 (342–948)       |
| Key to frame p50 (ms)             | 48.1 (24.4–225.5)   | 60.1 (18.2–145.8)      | 28.8 (18.3–69.4)    |
| Key to frame p95 (ms)             | 600.2 (458.5–768.7) | 2573.0 (2108.0–3025.9) | 290.2 (144.4–601.8) |
| Key to frame max (ms)             | 722.6 (529.0–895.7) | 2573.0 (2108.0–3025.9) | 397.4 (188.5–921.2) |
| JS heap before (MB)               | 72.5 (72.0–73.5)    | 318.1 (309.1–326.9)    | 84.1 (82.2–85.8)    |
| JS heap after (MB)                | 74.4 (73.3–76.2)    | 84.9 (83.5–86.4)       | 83.3 (81.6–84.9)    |
| Timeline rows drawn before        | 15 (13–15)          | 2030 (1970–2090)       | 30 (30–30)          |
| DOM nodes before                  | 5986 (5502–6366)    | 54589 (52885–56293)    | 3374 (3206–3542)    |
| DOM nodes after                   | 5518 (5014–6116)    | 3228 (3083–3384)       | 2846 (2690–3002)    |
| Scrolling: distance each way (px) | 60101 (58938–60202) | 60000 (60000–60000)    | 60000 (60000–60000) |
| Scrolling: time taken (ms)        | 10205 (9993–15628)  | 38552 (28098–48821)    | 14262 (10129–14898) |
| Scrolling: dropped frames         | 1425 (1205–2310)    | 6194 (3777–7962)       | 2043 (976–2201)     |
| Scrolling: dropped frames (%)     | 82 (80–89)          | 95 (91–96)             | 85 (66–87)          |
| Scrolling: longest frame (ms)     | 135.4 (109.3–188.7) | 418.0 (264.8–588.8)    | 182.5 (123.5–212.0) |
| Scrolling: long tasks (total ms)  | 7337 (7213–11205)   | 31291 (21324–42334)    | 2835 (99–4021)      |
| Scrolling: main-thread tasks (ms) | 10075 (9828–15499)  | 38433 (27858–48893)    | 14021 (9606–14655)  |
| Load to quiet (ms)                | 3004 (2913–3029)    | 2347 (2240–2431)       | 2435 (2211–2499)    |
| Paging in all history (ms)        | 8971 (8672–10257)   | 11146 (9481–12710)     | 7727 (6148–8099)    |

## Results without typing

Three runs each with `--no-typing`, to separate the stream from the composer.

| Scenario           | Scripting, stock | Scripting, treflex | Main-thread tasks, stock | Main-thread tasks, treflex | Dropped frames, stock | Dropped frames, treflex |
| ------------------ | ---------------- | ------------------ | ------------------------ | -------------------------- | --------------------- | ----------------------- |
| Short, no throttle | 230 (207–232)    | 110 (101–117)      | 755 (675–766)            | 323 (294–341)              | 13 (11–47)            | 3 (2–4)                 |
| Short, 4×          | 1053 (1031–1272) | 590 (527–604)      | 2624 (2510–3036)         | 1398 (1254–1446)           | 210 (209–273)         | 87 (74–91)              |
| Long, no throttle  | 536 (498–567)    | 650 (576–702)      | 1092 (1026–1190)         | 1035 (905–1134)            | 63 (55–66)            | 95 (80–105)             |
| Long, 4×           | 2761 (2388–3631) | 2904 (2572–2910)   | 4352 (3859–5719)         | 4185 (3630–4262)           | 542 (465–726)         | 580 (508–583)           |

The pattern is the same without typing, so the composers aren't what sets the clients apart. Both use the same ProseMirror editor.

## Treflex since November

Eight treflex builds on 2026-12-29, in the same Chrome against one server, on the short thread without throttling. Medians of 5. The server had only these runs' threads, and memory grows with the sidebar, so don't compare these with the tables above.

| Build                                | Scripting, typing (ms) | Scripting, no typing (ms) | JS heap before (MB) |
| ------------------------------------ | ---------------------- | ------------------------- | ------------------- |
| 22 November, `d221e6f2aa0`           | 81                     | 63                        | 22.4                |
| 24 November, `fadedc11fa9`           | 91                     | 71                        | 24.7                |
| 9 December, `31271ae1e45`            | 93                     | 75                        | 24.7                |
| 23 December, `8eed1221253`           | 97                     | 75                        | 27.1                |
| 27 December, `6cc45fc8963`           | 108                    | 83                        | 29.3                |
| Before stock's editor, `f1bc09f5572` | 116                    | 91                        | 29.6                |
| With stock's editor, `eabd8524a82`   | 130                    | 96                        | 30.6                |
| 29 December, `778c1ea1ca6`           | 153                    | 99                        | 37.2                |

- **Typing.** CPU profiles of typing 44 characters, medians of 7: 30 ms before stock's editor, 56 ms with it, and about 70 ms after the message box's later work on 28 December.
- **The stream.** It grew in small steps. The two largest costs the profiles name in that last build are `followOffers` copying state (since fixed, see below) and the sidebar's row guard, about 11 ms a turn each. Builds without them timed the same as today's within the noise (133 ms against 141 and 134, medians of 8).
- **Memory.** It grew with the code loaded at start, 2.45 to 6.35 MB, and with the state behind each sidebar row. The largest step, about 5 MB, came on 28 December between `3bc551c1d25` and `f837e580f48`.

## State copied during a turn

What treflex copies when an action reads state, before and after the reads that run while a reply streams took only the fields they use. One turn on a thread of about 430 turns with all its history paged in, and 113 threads in the sidebar, 2026-12-29.

| Per turn                           | Before               | After              |
| ---------------------------------- | -------------------- | ------------------ |
| Objects copied, panels setting off | 296,700              | 1,298              |
| Objects copied, panels setting on  | 279,577              | 1,214              |
| Time copying, setting off and on   | 185 ms, 141 ms       | 1 ms, 1 ms         |
| Scripting, no typing               | 686 ms (651-907)     | 655 ms (641-719)   |
| All main-thread work, no typing    | 1,013 ms (974-1,316) | 893 ms (840-1,035) |

The copying times come from unminified builds with counters in them, so they overstate a real turn's. The last two rows are medians and ranges of 8 alternating runs of production builds, without throttling and with the setting off. Scripting's fall is within the noise. All main-thread work was lower in 7 of the 8 pairs.
