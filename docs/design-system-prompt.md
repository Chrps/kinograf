# Design system prompt

Paste the block below into Claude Design to generate the design system. It is
deliberately a *system* brief — tokens, rules and rationale — not a component
library request. Components come later, from these decisions.

---

Design a design system for **a personal film tracker** — a movie recommender,
watchlist and viewing dashboard. It is a static single-page web app: browse and
search films, keep a watchlist, log and rate what you've watched, read stats
about your own viewing history, and get recommendations derived from that log.
One primary user (its author), signed-out visitors welcome. Dense with real
data, used most nights for a few minutes at a time.

The system has two jobs at once, and neither may be sacrificed for the other:
it is a **portfolio piece** that should make a design-literate stranger stop and
look, and it is a **daily driver** its author has to enjoy using for years.

## The feeling to hit

Start from the streaming-service instinct — big artwork, deep ground, posters
carrying the colour — then correct it in one direction: **toward the workshop**.
This is a tool built by a programmer for their own use, and it should look like
a well-made instrument rather than a storefront. Precise, quiet, confident.
Beautiful the way a good code editor theme, a technical chart or a Swiss railway
timetable is beautiful: nothing decorative, everything considered.

Flashy is allowed, but it must be **earned by content, not applied as chrome**.
The artwork is the spectacle; the interface is the frame around it. When the
interface itself is exciting, it should be because information is arranged well
— a stat that lands, a rating scale you can read at a glance, a search result
list you can scan without slowing down.

**Anti-goals, stated plainly.** No Matrix, no terminal-green-on-black, no
glitch, scanlines, CRT curvature, "hacker" tropes, ASCII art, or neon cyberpunk.
No brutalist raw-HTML pose. No corporate SaaS blandness either — greys with a
single blue accent is a failure state. Not gamified: no badges, no confetti, no
streak flames. Restraint is not the same as dullness, and the system must not
resolve the tension by simply becoming plain.

## What "programmer looking" means here, concretely

- A monospace face is a **structural** choice, not a costume. It carries
  numbers, dates, runtimes, IDs, counts, ratings, keyboard hints — anything a
  reader compares, aligns or scans in a column. Prose and titles stay in a
  proportional face. Define this boundary explicitly as a rule.
- Tabular figures, aligned decimals, consistent digit width wherever numbers
  stack.
- Information density above the web average, achieved through **tight,
  disciplined spacing and small confident type**, never through crowding.
- Keyboard-first is a design constraint, not an add-on: the system must define
  focus, shortcut-hint, and command-surface treatments as first-class tokens.
- Honesty about state. Loading, empty, stale, partial and error states get real
  design attention — they are where most systems quietly stop caring, and where
  this one should visibly not.

## Deliverables

Produce the **system**, not screens or components. Specifically:

1. **Principles** — four to six, each a sentence plus a line on what it rules
   out. Written so they can settle an argument later.
2. **Colour.** Dark as the primary mode, light mode designed rather than
   inverted. Give a full neutral ramp with named steps and stated usage,
   surface/elevation logic, and a small set of semantic roles (accent, and
   whatever positive/caution/negative roles the product genuinely needs — do not
   pad the list). Resolve the hardest problem explicitly: **poster artwork
   brings its own uncontrolled colour into every view.** Decide how the chrome
   stays coherent against it — containment, desaturation, scrims, borders,
   accent extraction, or a rule that artwork colour never leaks into UI colour.
   State the decision and why. Every text/background pair meets WCAG AA (AA
   Large for display type), and say so per token rather than as a blanket claim.
3. **Typography.** Two families at most, both freely licensed and web-safe to
   self-host. A scale with named roles, and for each: size, line height,
   weight, tracking, and where it is used. Include the proportional/monospace
   boundary rule from above.
4. **Space, sizing and rhythm.** A base unit and scale, radii, border weights,
   control heights, hit targets, and the grid — including how a poster grid
   reflows from wide to phone.
5. **Elevation and depth.** In a dark-first interface, shadow is weak. Decide
   what actually carries hierarchy — surface lightness, hairline borders,
   spacing — and rank the methods.
6. **Motion.** Durations, easing curves, and what each is for. Bias toward fast
   and few. Define the reduced-motion behaviour alongside, not as an
   afterthought.
7. **Data-display rules.** This app is half dashboard: charts of viewing over
   time, rating distributions, genre breakdowns. Specify a categorical palette
   that survives both modes, how a rating is rendered, how sparse or missing
   data reads, and the numeric formatting conventions (dates, runtimes, counts).
8. **Iconography and imagery.** Stroke weight, sizing, alignment to the type
   scale; poster aspect ratios, radii, and the fallback when artwork is
   missing — a common case with real film metadata and a chance to show taste.
9. **Voice.** How the interface talks in labels, empty states and errors.
   Short, plain, unapologetic; no exclamation marks, no cuteness.
10. **Tokens.** The whole system as a flat, named, implementation-ready token
    set with both mode values — CSS custom properties, semantic names that say
    role not appearance.

For each significant decision, give one line of reasoning. The portfolio value
is in the thinking being visible, and it is what makes the system extensible
later.

## Constraints

- Web, self-hosted assets only. No paid fonts, no icon service, no CDN
  dependency. Solid + Vite, plain CSS custom properties — assume no Tailwind
  and no component framework.
- Dark and light both real, switchable, and both first-class.
- Accessible by default: AA contrast, visible focus everywhere, reduced-motion
  honoured, nothing conveyed by colour alone.
- Must hold up on a phone, and must not waste a 27" screen.

## What is open to you

The palette itself, the type pairing, the accent strategy, the name and any
identity mark, and how far to push the ornamental edge. Make a strong,
opinionated choice rather than a safe average, and defend it in a line. If a
single distinctive idea can run through the whole system — one motif, one
structural conceit — find it and commit to it.

Present the result as a written specification with swatches, specimens and
scale samples: something readable as a document, not a page of demo widgets.
