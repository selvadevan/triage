# Triage

A single-file task list that works out urgency instead of asking you for it.

**[Live demo](https://triage-tasks.netlify.app)** — it runs entirely in your
browser and saves to `localStorage`, so anything you type there stays on your
machine and reaches nobody, me included.

Most task apps store a priority you typed. That number is a snapshot of how you
felt on a Tuesday, and it rots quietly — the task you marked "high" three weeks
ago is still high, and the one you marked "low" is now overdue. Triage stores the
facts that don't rot (a deadline, an estimate, whether the deadline is real) and
derives the ranking from them every time the page renders.

No build step, no dependencies, no account. Download `index.html`, open it,
start typing.

---

## Quick start

```bash
git clone https://github.com/selvadevan/triage.git
cd triage
open index.html          # or just double-click it
```

That's the whole installation. Data goes to `localStorage`, so it stays in that
browser on that machine. Use **Export** to get a JSON file out, **Import** to
move it somewhere else, or plug in a real backend — see
[Plugging in your own storage](#plugging-in-your-own-storage).

---

## The idea

Three things decide what you should work on next, and only one of them is
usually recorded:

1. **How long it takes.** A two-hour job due Friday is not the same as a
   ten-minute job due Friday, even though both say "Friday".
2. **How much slack is left.** Days until the deadline, minus the working days
   the estimate actually needs at your real capacity. Slack is what shrinks
   while you sleep, which is why urgency has to be computed rather than typed.
3. **Whether the deadline is real.** A submission portal closing is not the same
   kind of fact as a date you picked to feel organised.

Triage adds three more that change which task genuinely comes first:

4. **Depth.** You get a few hours of real concentration a day, not eight. A
   system that treats "prove the lemma" and "reply to the registrar" as
   interchangeable 45-minute blocks will spend your best hours on email.
5. **Leverage.** A ten-minute email that unblocks three weeks of someone else's
   work outranks almost anything else you could do with those ten minutes.
6. **Starvation.** Sorting by urgency structurally hides long-horizon work. The
   thesis chapter with no deadline never wins a fight against anything, so
   Triage tracks when each thread was last touched and says so out loud.

---

## Capturing a task

Type the title in plain words. Tap the rest.

```
┌────────────────────────────────────────────────┐
│ prove the convergence lemma              [Add] │
└────────────────────────────────────────────────┘
  ▶ Thread, time, deadline, flags
```

The chip rows stay folded away until you want them, so the common case is one
box and one button. Click that row to open them:

```
  ▼ Thread, time, deadline, flags

 Thread   [ Inbox ▾ ]       Where [ Thread default ▾ ]
 Time     [15m] [30m] [45m] [1h] [ 2h ] [4h]
 When     [Today] [Tomorrow] [Friday] [In a week]  [ date ▾ ]
 Deadline [ Hard ] [Soft] [Self-imposed]
 Flags    [Important] [Critical] [Unblocks work]  [Waiting on…]
```

Open or closed is remembered per browser. While closed, the row reports the
draft — `2h · due tomorrow · critical` — so a task you set up by typing stays
legible without expanding anything.

Nothing is required. Anything you skip is inherited from the thread, which is
what keeps capture to a few seconds. The deadline row only appears once there's
a date, because hardness means nothing without one. After you add, a line
confirms what was captured — including the values that came from the thread —
so the defaults are visible rather than magic.

### Typing, for when you're fluent

The same fields have text tokens. They aren't a second system: a typed token
writes into the same draft and lights up its chip, and tapping a chip strips the
token it conflicts with, so the text and the chips can never disagree.

```
prove the convergence lemma #thesis ~3h ^dec12 =hard !! *
```

Tokens can go anywhere except `?`, which must come last. Whatever isn't a token
becomes the task name.

| Marker | Sets | Accepted values |
|---|---|---|
| `#` | Thread | Any prefix of a thread name, punctuation ignored — `#thesis`, `#adm` |
| `~` | Estimate | `~20` (bare = minutes) · `~20m` `~20min` `~20mins` · `~2h` `~2hr` `~2hrs` · `~1.5h` · 1 min to 48 h |
| `^` | Deadline | `^today` `^tom` · `^mon`…`^sun` · `^dec5` `^5dec` · `^2027-03-09` · `^+5d` `^+3w` `^+2m` · `^+5` (bare = days) |
| `@` | Context | `@anywhere` `@travel` `@bigscreen` `@campus` `@market`, or any prefix — `@t`, `@b` |
| `=` | Deadline hardness | `=hard` `=soft` `=none`, or any prefix |
| `!` | Importance | `!` important · `!!` critical |
| `*` | Leverage | Lone asterisk: this unblocks other work |
| `?` | Waiting on | Everything after the `?` to end of line |

A token with an unparseable value is left in the title rather than dropped, so
nothing is ever silently lost.

**Defaults:** 45-minute estimate, the `Inbox` thread, the thread's depth and
context, normal importance, no deadline. A date given without `=` is treated as
soft.

---

## The scoring model

Every open task gets a score from 0 to 100, recomputed on render. Press **Why**
on any row to see the breakdown for that task.

```
estimateDays = estimateHours / deepHoursPerDay
slack        = daysUntilDeadline − estimateDays
```

| Component | Points | Rule |
|---|---|---|
| Time pressure | 0 – 58 | `58 × decay(slack) × hardness` |
| Overdue | 0 – 12 | `min(12, 4 + 2 × daysOverdue)`, on top of full time pressure |
| Importance | 0 / 8 / 16 | normal / important / critical |
| Thread weight | 0 / 4 / 8 | normal / elevated / load-bearing |
| Leverage | 0 or 12 | set by `*` |
| Starvation | 0 – 10 | `2.5` per full week the thread has gone untouched |
| Quick win | 0 or 4 | ≤ 15 minutes **and** at least important |

where

```
decay(slack) = 1                 if slack ≤ 0
             = 1 / (1 + slack/3) otherwise

hardness     = 1.0   hard  (external, fixed)
             = 0.62  soft  (promised to someone)
             = 0.30  none  (self-imposed)
```

The decay curve is the part worth understanding, because it's what makes the
ordering feel right rather than merely sorted:

| Slack | 0 days | 3 days | 6 days | 9 days | 30 days |
|---|---|---|---|---|---|
| Time pressure (hard deadline) | 58 | 29 | 19 | 15 | 5 |

Pressure roughly halves for every three days of buffer. A task with a month of
slack contributes almost nothing, which is correct — it is not yet a problem —
and it climbs on its own as the month passes, with no input from you.

A task with no deadline scores close to zero by design. It surfaces through the
starvation mechanism and the weekly review instead, not by competing on urgency
it doesn't have.

---

## Views

**Today** picks one deep task, then two medium blocks, then batches the admin so
it happens in one sitting instead of fragmenting the day. The chosen task sits
at the top with its score and the reasoning behind it.

**Queue** is everything actionable, highest pressure first, filterable by where
you are and how much concentration you have.

**Waiting** holds anything blocked on another person, counting days. These leave
the active list — latency you don't control shouldn't clutter the work you do —
but they're chased in the weekly review once they pass a week.

**Threads** shows open work and last-touched date per thread, and flags anything
untouched for ten days as starving.

**Review** is the ten-minute weekly pass: what shipped, which threads are
starving, who needs chasing, what's overdue, which no-deadline tasks are three
weeks old and should be deleted, and whether the next seven days are
oversubscribed.

**Done** is the last sixty completed tasks.

### Contexts

`@travel` is the one that earns its keep. Filter to it on a plane and anything
needing a big screen, a lab machine or a campus login disappears. `@market` only
surfaces during market hours on weekdays.

---

## Configuration

Two numbers under **Settings**, and they matter:

- **Deep hours a day** (default 3) — the honest count of hours you do real work
  in, not hours at a desk. Every slack calculation divides by this. Setting it
  to 8 will tell you a deadline is comfortable when it is not.
- **Usable hours a week** (default 30) — total including admin. Drives the
  over-commitment check.

Threads are edited in place under **Threads**: name, weight, default depth,
default context, archive.

---

## Plugging in your own storage

Triage reaches storage through one interface. Assign an object to
`window.TRIAGE_STORE` before the page script runs and it will be used instead of
`localStorage`.

```js
window.TRIAGE_STORE = {
  // Required. Resolve with the whole dataset.
  load() {
    return fetch('/api/triage').then(r => r.json());
    // -> { tasks: [...], threads: [...], settings: {...} }
  },

  // Required. Called after every change. Reject to surface an error
  // banner — Triage keeps the change on screen rather than losing it.
  saveTask(task)         { return api.put('/tasks/' + task.id, task); },
  deleteTask(id)         { return api.del('/tasks/' + id); },
  saveThread(thread)     { return api.put('/threads/' + thread.id, thread); },
  saveSettings(settings) { return api.put('/settings', settings); },

  // Optional. Call the callback when data changes elsewhere — another
  // device, another tab, a websocket push.
  subscribe(onChange) {
    socket.on('triage:update', state => onChange(state));
  }
};
```

Load it before `index.html`'s own script — a `<script src="adapters/mine.js">`
in the `<head>` is enough, since the page script is at the end of `<body>`.

Two worked examples are in [`adapters/`](adapters/):

- **`rest.js`** — a generic REST backend, the one to copy and adapt.
- **`claude-artifact.js`** — syncs through a Claude artifact's database, which
  is where this tool was originally built. Gives you cross-device sync with no
  server of your own.

A store that throws, rejects or hangs degrades gracefully: Triage shows the
reason in a banner, keeps your data in memory, and tells you to export. It never
pretends a failed write succeeded.

---

## Data format

Export produces, and import accepts:

```json
{
  "format": "triage",
  "version": 1,
  "exportedAt": "2026-11-28T18:00:00.000Z",
  "tasks": [
    {
      "id": "tkx1a2b3c",
      "title": "prove the convergence lemma",
      "doneCrit": "lemma 3.2 stated and proved, not typeset",
      "thread": "thesis",
      "estMins": 180,
      "depth": null,
      "context": null,
      "due": "2026-12-12",
      "hardness": "hard",
      "importance": 3,
      "leverage": true,
      "blockedBy": "",
      "status": "open",
      "createdAt": "2026-11-28T12:00:00.000Z",
      "touchedAt": "2026-11-28T12:00:00.000Z",
      "completedAt": null
    }
  ],
  "threads": [
    {
      "id": "thesis",
      "name": "Thesis",
      "slug": "thesis",
      "weight": 3,
      "defDepth": "deep",
      "defContext": "bigscreen",
      "archived": false
    }
  ],
  "settings": { "deepHoursPerDay": 3, "usableHoursPerWeek": 30 }
}
```

`depth` and `context` are `null` when inherited from the thread. `status` is
`open`, `done` or `parked`. `hardness` is `hard`, `soft` or `none`.

---

## Tests

```bash
npm install
npm test
```

Loads `index.html` in jsdom and checks the parser, the scoring model's
monotonicity, every view, the localStorage round-trip, corrupt-data recovery,
HTML-injection safety and the custom-store hook — including that a rejected
write reaches the user. No browser and no network.

---

## Hosting your own

It's a static file, so anywhere that serves HTML works — GitHub Pages, Netlify,
Cloudflare Pages, S3, or a directory on your own box.

A `netlify.toml` is included: publish the repo root, no build command, and
`index.html` marked `must-revalidate` so a deploy actually reaches people who
already have the page open rather than sitting behind a stale cache. Connect the
repo in Netlify and every push deploys itself.

---

## Browser support

Any browser from the last few years. No framework, no transpiler, no polyfills.
Respects `prefers-color-scheme` and `prefers-reduced-motion`.

---

## Licence

MIT. See [LICENSE](LICENSE).
