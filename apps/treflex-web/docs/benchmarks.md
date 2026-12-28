# Benchmarks: a streaming turn, treflex against stock

Measured 2026-12-29 on `feat/timeline-keys` at `29c23afdfb0`. The script is in [`bench/stream`](../bench/stream/README.md), and the raw runs are [`2026-12-29-typing.json`](../bench/stream/data/2026-12-29-typing.json) and [`2026-12-29-no-typing.json`](../bench/stream/data/2026-12-29-no-typing.json).

These replace the figures of 2026-11-22. The timeline's scroller has since become bottom-anchored (`column-reverse`), and the old script took `scrollTop` 0 for its top, so on the long thread it no longer reached treflex's "Load earlier". Two more things changed in the script: dropped frames are counted against the display's refresh interval, where a run's own median interval let a slow run hide its drops, and each run now scrolls through the thread before the turn. Both clients, Chrome and the thread have changed too, so don't compare the two dates row by row.

## Reading

**On a short thread treflex is lighter on every measure of the stream.** Stock spends about twice treflex's scripting time and its total main-thread time. At 4× throttle it drops 266 frames against 84, and the p95 from keydown to the next frame is 238 ms against 54 ms.

**On a long thread with its history paged in, stock is lighter.** Treflex keeps every row it has shown mounted, about 1,800 rows against stock's 13:

- **Memory.** 285 MB of JS heap against 67 MB, until the next turn starts. It then falls to 79 MB.
- **Scrolling.** Over the same 60,000 px up and back, treflex drops 52% of frames unthrottled against stock's 12%. At 4× both are poor: treflex drops 92% and takes 30 s, stock drops 85% and takes 12 s.
- **The start of a turn.** Treflex takes the earlier rows out in one task, which makes up most of the 472 ms of long tasks unthrottled and holds the worst keystroke for 381 ms (2.1 s at 4×).

Scripting and total main-thread time during the turn are inside the noise on the long thread, because that one task cancels out what treflex saves on the stream.

The long thread at 4× varies most. Treflex's run 1 took 63 s to scroll with a 2.0 s frame, against 26–31 s in its other four.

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
- **Composer.** ProseMirror in stock, a textarea in treflex. The no-typing check separates it from the stream.
- **Sidebar.** Treflex shows a per-second elapsed timer for a working thread; stock doesn't.

## Results with typing

Medians, with the min–max of the runs in brackets.

### Short thread

| Metric                     | Stock            | Treflex          | Stock, 4×           | Treflex, 4×       |
| -------------------------- | ---------------- | ---------------- | ------------------- | ----------------- |
| Scripting (ms)             | 320 (273–367)    | 171 (166–206)    | 1602 (1276–1707)    | 792 (716–1008)    |
| Layout (ms)                | 21 (19–24)       | 16 (15–17)       | 101 (85–112)        | 69 (63–86)        |
| Style recalc (ms)          | 95 (73–112)      | 16 (15–18)       | 350 (284–368)       | 72 (64–75)        |
| All main-thread tasks (ms) | 922 (746–1069)   | 501 (433–578)    | 3623 (2753–3684)    | 1804 (1621–2453)  |
| Long tasks (count)         | 0 (0–0)          | 0 (0–0)          | 7 (5–8)             | 3 (2–7)           |
| Long tasks (total ms)      | 0 (0–0)          | 0 (0–0)          | 612 (403–736)       | 210 (162–508)     |
| Long-frame blocking (ms)   | 0 (0–0)          | 0 (0–0)          | 338 (200–411)       | 103 (79–194)      |
| Dropped frames             | 15 (7–34)        | 3 (2–4)          | 266 (199–351)       | 84 (67–121)       |
| Key to frame p50 (ms)      | 8.5 (8.0–9.5)    | 7.1 (6.3–8.0)    | 21.9 (19.3–31.1)    | 13.9 (13.2–17.9)  |
| Key to frame p95 (ms)      | 16.4 (13.3–23.0) | 9.6 (8.7–13.8)   | 237.6 (89.4–342.7)  | 53.9 (47.4–64.3)  |
| Key to frame max (ms)      | 26.6 (19.2–41.8) | 12.0 (11.3–34.5) | 297.0 (277.8–345.5) | 85.7 (54.6–100.7) |
| JS heap before (MB)        | 55.8 (54.5–57.1) | 37.3 (36.8–37.8) | 56.2 (54.8–57.1)    | 37.4 (36.9–38.0)  |
| JS heap after (MB)         | 60.7 (59.4–62.0) | 40.2 (39.6–40.7) | 60.9 (59.7–62.1)    | 40.3 (39.7–40.8)  |
| DOM nodes after            | 3635 (3288–3960) | 1812 (1708–1916) | 3719 (3383–4044)    | 1838 (1734–1942)  |
| Load to quiet (ms)         | 2870 (2786–3087) | 2337 (2167–2659) | 2811 (2717–3085)    | 2205 (2161–2291)  |

The thread is too short for its scroll to say anything: neither client dropped more than 1% of frames.

### Long thread, all history paged in

| Metric                            | Stock               | Treflex             | Stock, 4×           | Treflex, 4×            |
| --------------------------------- | ------------------- | ------------------- | ------------------- | ---------------------- |
| Scripting (ms)                    | 623 (579–658)       | 750 (711–1090)      | 3068 (2849–3794)    | 3241 (2725–5763)       |
| Layout (ms)                       | 22 (22–23)          | 15 (14–19)          | 96 (88–105)         | 53 (45–76)             |
| Style recalc (ms)                 | 89 (81–93)          | 10 (9–14)           | 299 (275–303)       | 47 (38–79)             |
| All main-thread tasks (ms)        | 1257 (1192–1358)    | 1252 (1174–1772)    | 4977 (4744–5890)    | 4642 (3886–8079)       |
| Long tasks (count)                | 0 (0–1)             | 1 (1–2)             | 31 (25–33)          | 12 (10–15)             |
| Long tasks (total ms)             | 0 (0–52)            | 472 (436–709)       | 2563 (2137–3380)    | 3334 (2743–6645)       |
| Long-frame blocking (ms)          | 0 (0–5)             | 424 (388–613)       | 1212 (996–1897)     | 2824 (2282–5958)       |
| Dropped frames                    | 49 (44–70)          | 100 (83–139)        | 572 (483–661)       | 640 (462–1043)         |
| Key to frame p50 (ms)             | 8.4 (7.9–8.6)       | 7.5 (6.7–7.9)       | 39.4 (30.1–144.6)   | 24.4 (14.7–267.1)      |
| Key to frame p95 (ms)             | 38.2 (13.2–40.1)    | 20.0 (13.3–38.1)    | 598.0 (462.5–774.3) | 2136.6 (321.6–3488.5)  |
| Key to frame max (ms)             | 47.3 (19.3–78.8)    | 380.5 (313.4–557.1) | 684.5 (682.6–816.3) | 2136.6 (1826.4–3488.5) |
| JS heap before (MB)               | 66.8 (65.1–67.9)    | 284.8 (279.0–290.8) | 66.5 (65.5–67.0)    | 286.2 (280.4–292.2)    |
| JS heap after (MB)                | 69.5 (67.9–70.2)    | 78.6 (77.1–79.7)    | 69.1 (68.1–70.0)    | 78.5 (77.2–79.8)       |
| Timeline rows drawn before        | 13 (13–13)          | 1810 (1770–1850)    | 13 (13–13)          | 1820 (1780–1860)       |
| DOM nodes before                  | 4266 (3930–4602)    | 48412 (47276–49548) | 4266 (3930–4602)    | 48670 (47534–49806)    |
| DOM nodes after                   | 4016 (3680–4352)    | 2734 (2630–2838)    | 4016 (3680–4352)    | 2734 (2630–2838)       |
| Scrolling: distance each way (px) | 60101 (60000–60101) | 60000 (60000–60000) | 60101 (60000–60101) | 60000 (58800–60000)    |
| Scrolling: time taken (ms)        | 6213 (6183–6218)    | 7601 (7510–8197)    | 12036 (9284–15663)  | 29700 (25526–63187)    |
| Scrolling: dropped frames         | 108 (101–153)       | 562 (550–910)       | 1513 (1063–1955)    | 3914 (3301–8843)       |
| Scrolling: dropped frames (%)     | 12 (10–17)          | 52 (50–66)          | 85 (78–87)          | 92 (91–97)             |
| Scrolling: longest frame (ms)     | 20.6 (17.7–27.5)    | 61.1 (47.0–78.9)    | 141.3 (107.9–178.0) | 270.5 (261.2–2023.3)   |
| Scrolling: long tasks (total ms)  | 0 (0–0)             | 166 (0–2380)        | 8675 (6714–11236)   | 22714 (18732–55627)    |
| Scrolling: main-thread tasks (ms) | 2400 (2151–2788)    | 5875 (5781–7303)    | 11898 (9056–15506)  | 29433 (25205–63205)    |
| Load to quiet (ms)                | 2969 (2864–3058)    | 2249 (2221–2368)    | 3016 (2830–3046)    | 2237 (2200–2256)       |
| Paging in all history (ms)        | 7952 (7901–9176)    | 8652 (8453–8947)    | 8102 (7930–9273)    | 10124 (8630–11932)     |

## Results without typing

Three runs each with `--no-typing`, to separate the stream from the composer.

| Scenario           | Scripting, stock | Scripting, treflex | Main-thread tasks, stock | Main-thread tasks, treflex | Dropped frames, stock | Dropped frames, treflex |
| ------------------ | ---------------- | ------------------ | ------------------------ | -------------------------- | --------------------- | ----------------------- |
| Short, no throttle | 230 (207–232)    | 110 (101–117)      | 755 (675–766)            | 323 (294–341)              | 13 (11–47)            | 3 (2–4)                 |
| Short, 4×          | 1053 (1031–1272) | 590 (527–604)      | 2624 (2510–3036)         | 1398 (1254–1446)           | 210 (209–273)         | 87 (74–91)              |
| Long, no throttle  | 536 (498–567)    | 650 (576–702)      | 1092 (1026–1190)         | 1035 (905–1134)            | 63 (55–66)            | 95 (80–105)             |
| Long, 4×           | 2761 (2388–3631) | 2904 (2572–2910)   | 4352 (3859–5719)         | 4185 (3630–4262)           | 542 (465–726)         | 580 (508–583)           |

The pattern is the same without typing, so the composers aren't what sets the clients apart.
