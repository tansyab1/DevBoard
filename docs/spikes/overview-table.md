# Spike T-149: rows that grow in a virtualised native table

Requirement: R-010, "Long lists". Design: ux-spec.md S2, plan §7, architecture §8 "Virtualised lists and sticky headers". Date: 2026-12-29. Base commit: `7380daa`.

## Result

**T-073 can build the approved design: a native table with spacer rows, `@tanstack/react-virtual` and `measureElement`. The defaults of the library are not enough. With the five rules of §1, no painted frame moved the rows by more than 0.5 px in Chromium, Firefox or WebKit.** One flaw stays in WebKit (§3).

| Question of the task                                       | Answer                                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Do 200 rows of unequal height keep the scroll position?    | Yes, with the rules of §1. With the defaults, rows move by up to 63 px (§2)                    |
| Does Tab reach every row?                                  | Yes, all 200 in order, forward and back, in three engines. Firefox covers a few stops partly, also without virtualisation (§4)            |

## 1. The way for T-073

1. **Borders that do not collapse.** `border-separate border-spacing-0` on the table, and the line of a row on its cells. `components/ui/table.tsx` now draws it on the `tr`, where `separate` shows none. With collapsed borders a row is 0.5 px (Chromium) or 1 px (WebKit) lower beside a spacer row, so its size changes each time the range moves.
2. **`overflow-anchor: none` on `main`, not on the list.** Otherwise browser and library both correct the same growth, and the rows move twice. On the list alone it is not enough: the browser then holds on to another element of `main`, and the rows jump when something above the list grows. T-073 found this, after the measurements of §2.
3. **Exact sizes.** The library rounds to whole pixels, but rows are 48.5 px high. `measureElement` returns `entry?.borderBoxSize?.[0]?.blockSize ?? element.getBoundingClientRect().height`.
4. **Count the bars.** By default the library corrects only for rows above the window, not for those behind the top bar and the header row:

   ```ts
   virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, { scrollOffset }) =>
     item.end <= (scrollOffset ?? 0) + barsHeight + 1; // 84 px, from the tokens; 1 px for rounding
   ```

5. **Correct for what grows above the list**, such as the stale banner. A `ResizeObserver` on `main` reads the top of the list. If it moved while the list is scrolled, it calls `scrollBy` with the difference, sets `virtualizer.scrollOffset = window.scrollY`, and then the new `scrollMargin`. Without the second step the library writes its old position back, and the rows move by 56 px. `scrollOffset` is a public field, but its documentation does not cover this use.

Also needed:

- `table-layout: fixed` with the column widths of ux-spec.md, or columns change their width with the rows that are mounted.
- `rangeExtractor` with the focused row and 5 on each side. There can be two groups of rows, so also a spacer between them. A spacer is `<tr aria-hidden="true">` with one cell.
- `getItemKey` with the id of the app, and `overscan: 5`.
- Keys that cannot meet: a spacer key equal to an app id left old rows in the page of this spike.

**T-075 (cards)** can use the same code with `li`, `aria-setsize` and `aria-posinset`. Rules 2 to 5 count there too.

## 2. Scroll position

Each cell shows how far the first whole row moved, in px, in the painted frame where it was worst. Window 1440 × 800, scrolled to about 5,000 px. "Grows" is a name that needs more lines (+63 px).

| Change                          | No virtualisation, Chromium | Library defaults: Chromium / Firefox / WebKit | Rules of §1: Chromium / Firefox / WebKit |
| ------------------------------- | --------------------------- | --------------------------------------------- | ---------------------------------------- |
| A mounted row above grows       | 63                          | 0 / 0.5 / 61.5                                | 0 / 0 / 0.5                              |
| A row above, not mounted, grows | 63                          | 0 / 0 / 0                                     | 0 / 0 / 0                                |
| The row behind the header grows | 63                          | 63 / 63 / 0                                   | 0 / 0 / 0                                |
| "Full descriptions" on          | 177                         | 18 / 18 / 15                                  | 0 / 0 / 0                                |
| Window from 1440 to 1024        | 448.5                       | 8 / 8 / 8                                     | 0 / 0 / 0                                |
| A 56 px banner appears above    | 0                           | 56 / 0 / 0                                    | 0 / 0 / 0                                |

- **Chromium's own scroll anchoring does not work inside the table.** It corrected the banner and rows in the card list, but no row of the table. So a plain table does not solve the problem either.
- With the rules, the other sizes gave 0 as well: 320 px (cards) in all three engines, 768 px in Chromium and Firefox, and 1600 px with 200% text in Chromium.
- Leaving out only rule 2 moved the cards at 320 px by up to 192 px in Firefox and WebKit.
- The header row stayed right under the top bar: at 48 px at 768 and 1440 px, and at 96 px with 200% text. No width gave a sideways scroll bar, except as §3 says.
- A jump to the end shows row 200. In WebKit at 1440 px it stops 7 px before the end, because rows are measured on the way.

**Layout shift.** The CLS that Chromium reports for one growing row was 0.036 to 0.042 at 1440 px, although the row on the screen stayed in place. At 320 px a card that grew by 168 to 192 px gave 0.19 to 0.22, above the budget of 0.1. Chromium leaves out a shift within 500 ms of a click or key, but not one that comes from a sync. For T-128: measure with realistic changes.

## 3. What did not work

- **In WebKit, a correction cuts a running wheel movement short.** After rows above changed while they were not mounted, a step of 200 px upwards lost up to 42 px at 1440 px (8 px at 320 px). Rows and page stay together, so it is a shorter step and not a jump. Without such a change nothing was lost. Real Safari was not tried.
- **WebKit reports "ResizeObserver loop completed with undelivered notifications"** as an error of the page. It has no visible effect, but a test that fails on page errors must allow this one text.
- **Layout chosen in JavaScript.** The server does not know the width. It sent the wide table, and at 768 px the page then shifted with a CLS of 1.57, or 0.58 without virtualisation. The style sheet must choose between wide, compact and cards. At 1440 px the server's HTML gave a CLS of 0, with `initialRect` for the first rows.
- **200% text.** Fixed columns in `rem` need 1,556 px in the wide layout, so at 1440 px the page became 148 px too wide. The layout must follow the width in `rem`, as a container query does. Then 1440 px with 200% text shows cards, the same as 200% zoom.
- **Find in page** (Ctrl F) sees only mounted rows. This follows from virtualisation. "Filter apps" searches all.

## 4. Keyboard and semantics

Real key presses went from the switch above the table to the button after it, and back. A stop counts as covered if any part of it or its 4 px outline is behind a bar or outside the window.

| Page                          | Stops each way | Rows, in order | Covered, forward / back |
| ----------------------------- | -------------- | -------------- | ----------------------- |
| Chromium, 1440 px             | 1,218          | 200            | 0 / 0                   |
| Chromium, 768 px              | 818            | 200            | 0 / 0                   |
| Chromium, 320 px, cards       | 818            | 200            | 0 / 0                   |
| Chromium, 1600 px, 200% text  | 818            | 200            | 0 / 0                   |
| WebKit, 1440 px (Alt+Tab)     | 1,218          | 200            | 0 / 0                   |
| Firefox, 1440 px              | 1,218          | 200            | **5 / 6**               |
| Firefox, no virtualisation    | 1,218          | 200            | **5 / 6**               |
| Control: no `--sticky-extra`  | 1,218          | 200            | 0 / 160                 |

- **Firefox leaves some links partly outside the free area**, by at most 13 px with the outline, with and without virtualisation. So it is not caused by this design. The focus test of accessibility.md §7 will find it in Firefox, so its owner must decide what to do.

- Without the kept rows, Tab still reached all rows, because 5 rows are always mounted ahead. But after the wheel had moved the page 8,000 px, the focus was lost, and Tab went on in row 136 instead of row 7. With them, focus and all 11 rows stayed and Tab went on in row 7.
- The accessibility tree of Chromium has one table with 26 rows, 8 column headers and 25 row headers, and no spacer. `aria-rowcount` is 201, and `aria-rowindex` went from 84 to 108.
- **Not tried:** a screen reader. NVDA, VoiceOver and TalkBack must show whether "row 84 of 201" is read and whether their table keys reach the next row that is not mounted. This belongs to T-137.

## 5. Cost

Chromium with the processor slowed down 4 times, median of 5, 1440 px. The time ends after the next paint, except for the first column.

| Apps | Table   | First render | "Full descriptions" | Filter to half | Elements |
| ---- | ------- | ------------ | ------------------- | -------------- | -------- |
| 50   | plain   | 234 ms       | 113 ms              | 62 ms          | 2,282    |
| 50   | virtual | 182 ms       | 54 ms               | 65 ms          | 672      |
| 100  | plain   | 346 ms       | 185 ms              | 114 ms         | 4,513    |
| 100  | virtual | 174 ms       | 55 ms               | 67 ms          | 672      |
| 200  | plain   | 1,171 ms     | 568 ms              | 401 ms         | 8,981    |
| 200  | virtual | 186 ms       | 69 ms               | 70 ms          | 672      |

- A plain table of 200 apps breaks the budgets of 200 ms for an interaction and 100 ms for the filter on such a slow machine. The virtual one keeps both.
- The server's HTML has 172 KB instead of 1,528 KB, uncompressed.
- 40 wheel steps of 600 px without a pause showed no empty place in 77 painted frames, also with the slow processor.
- `@tanstack/react-virtual` 3.15.4 (MIT) is installed already and adds 13.3 KB gzipped. The overview loads 259.85 KB of its 300 KB now.

**Recommendation:** use the virtual table for every number of apps, and not only above 100. At 50 and 100 it is about as fast or faster, and one way has one set of tests. The price is that find in page then misses rows in short lists too. The design says "above 100 rows", so this needs a decision. Without it, T-073 builds and tests both ways.

**Changed on 2026-12-29, also only a recommendation:** keep the approved "above 100 rows". T-073 has built both ways, and the code for long lists, about 14 kB, now loads only for them. So the page is smaller with fewer apps, and find in page finds every app there. No approved text needs a change.

## 6. How it was tried

- `@tanstack/react-virtual` 3.15.4 with virtual-core 3.22.2, React 19.3.1, the real `Table`, badges, menus and popovers, the built CSS and fonts, 200 made-up apps with row heights from 48.5 px. A production bundle made with esbuild, not Next.js.
- The browsers of the pinned Playwright container: Chromium 161.0.8219.4, Firefox 162.0.1, WebKit 27.2. The last is the engine for Linux, not Safari.
- After each frame was painted, a script noted the place of the row. Reduced motion was on. The load of the computer was 7 to 30 on 32 threads, so the times of §5 are only good for comparing.
- The page and the scripts were kept outside the repository. No trial code is committed.
- **Not tried:** iOS and Android, where the library delays corrections during a swipe; touch; density comfortable; a change of the sort order while scrolled; the CSP of a production page.
