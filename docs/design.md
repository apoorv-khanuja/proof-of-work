# Design

The bar: it should feel like one careful hand made it. Quiet, exact, generous with space, and
obvious to use without instructions.

## Principles

1. **One idea per chapter, one stage per chapter.** The stage is the one large surface that holds
   the thing you can touch. If a chapter seems to need two, cut an idea or split the chapter.
2. **The interaction is the explanation.** A stage opens on something true and interesting, with no
   click needed. The words confirm what the reader just saw.
3. **Take things away.** No control that does not change the lesson, no number that is not needed,
   no label that repeats the picture, no border where space will do.
4. **Motion explains, then rests.** Two lengths and one curve: `--quick`, `--move`, `--ease`.
   Nothing loops while the reader reads. Under reduced motion the end state simply appears.
5. **Nothing jumps.** Keep the space a result will need before it arrives.
6. **Phone first.** Design at 390 px, then give it room. Controls sit under a thumb.

## A stage

**The budget: eight things at most.** One input, one picture, one action, one sentence and at most
three figures, plus a stamp. A second input needs a reason: chapter 4 has a message and a level,
chapter 6 has two sliders.

**The order: stamp, input, picture, actions, say, figures.** Leave out what a stage does not need.

**The width.** `.stage--narrow` (46rem) is the default, so the eye never travels. Wide is only for a
picture that cannot be read at that width. Today that is chapter 8 alone, whose chart holds three
days of hours.

- **Stamp** (`.stage__stamp`). One to a stage, always its first line. The chip, then "Block N · date"
  or a few words. A stage that depends on a block says which and when, as "Live" or "Snapshot". A
  simulation or scenario says "Illustrative". A chip never stands beside a control.
- **Input.** A field, a `.slider` or a `.seg`. A field's name stands above its control at every width,
  and so does the name of a group of radios (`.field` for both). A slider's name is on the left and
  its value on the right of the same line. Named places on a slider are `.slider__mark` buttons in a
  `.slider__track`. A name starts at its tick, or ends there with `--before`.
- **Picture.** One quiet `.stage__label` above it at most.
- **Actions** (`.stage__actions`). Three ranks, and no two look alike, on or off:

  | Rank | For | On | Off |
  | --- | --- | --- | --- |
  | `.btn--primary` | the one main action, first | filled orange | flat grey fill |
  | `.btn` | another action | outlined, `--control` | faint outline, `--off-edge` |
  | `.btn--quiet` | undo and reset | words alone, in ink | words alone |

  While something runs, "Pause" or "Stop" is outlined: the motion is the event, not the way to
  halt it. "Continue" is filled again, unless another control is the thing to touch.

  Off, the words are thin and in `--off-ink`. A grey fill at rest always means off. A button that
  stands alone is never quiet. One that cannot act stays put with `aria-disabled="true"`. The
  first press says what it does: "Start mining", "Run one period". Once it has run, the same
  button says "<Verb> again": "Mine again", "Run again", "Play again". Paused, it says "Continue",
  everywhere. While a press would drop what is running, it says "Start over". "Try again" is only
  for a part that failed to load.
- **Say** (`.stage__say`). The result in one plain sentence with the live number in it. `<strong>`
  goes only on the number that just changed. `--hold` keeps room for the longest real result: set
  `--lines` for each width.
- **Figures** (`.stats`). Unbounded at 28 px, everywhere, with a small muted label above and a small
  unit. Round to what a person can hold in their head. The exact value goes in "Numbers and sources".
  One figure on the page is larger, the years in chapter 4 (`.stat--big`), because it is the point.

## The signature: bits as glass

A hash is 256 small tiles: clear glass for 0, lit amber for 1. Say "zero bits" for the bits and
"clear" for the tiles, and keep to one of the two within a stage. In hex it is one line, or two
halves of 32 digits (`.hex--hash`).

- **The band** (`.bits__band`, from `createBits(...).paint(bytes, { band: n })`) is one edged shape
  around the clear run of a hash that won. It always holds the whole run and always looks the same.
  Words that name it take its colour with `.bits__run`.
- **The zone** (`{ zone: n }`) is what a target asks for: a light wash on tiles that must be clear.
  A lit tile there is ringed, with a thin line of the stage between ring and fill.
- **The flip** (chapter 1). The tiles that changed turn over once, corner to corner. The ones that did
  not shrink to dots, so what changed can be seen without counting.
- **The arrival** (`lightOnArrival`). The tiles of the hero and the ending light one after another
  the first time they are in view. In the ending they light from the last row up, then the band is
  drawn. Once in a visit.

## Colour and type

- **Orange means live or hot**: a lit bit, the primary action, what is changing now. Never a slider,
  a value, a bullet or a panel. Two quiet exceptions: the chapter number and the progress line.
- Charts use ink, muted grey, orange and at most one cool colour (`--cool`). The sun in chapter 8 is
  `--sun` inside an edge of `--sun-edge`, because the fill alone is too pale on white.
- `--fs-small` at `--w-label` for buttons and the names of controls. `--fs-hint` for all that
  describes. `--fs-title` is capped by width, so the longest word in a title fits: keep title words
  no longer than "control room", which stays on one line.
- Space, sizes and motion come from `tokens.css`.

## The page

- A chapter: "Chapter N", title, lede, a few sentences if the stage needs them, the stage, prose
  that names what the reader saw, then a closed "Numbers and sources". Prose stays in `--measure`.
- **Endings.** The last sentence of a chapter's prose hands over to the next chapter. There is no
  "Next" line. The page ends in `.finale` (`#end`), a screen of its own, with the tiles it began with,
  or the reader's own block if they mined one.
- One line between chapters: the one over "Numbers and sources". Space does the rest.
- "Block 0", and any "block N" in a sentence, has a no-break space.
- Links that leave the site get their arrow from `base.css`.
- States are sentences: "Found a practice block after
  61,204 tries." Never "Success!", never "Oops". Errors say what happened and what still works.
- One quantity, one form. If two chapters print it, both use the same helper in `format.js`.

## Charts

Canvas, with the helpers in `site/js/ui/canvas.js`. Colours and `--fs-chart` come from `tokens()`.
Label directly, keep the axes light, and give each chart a sentence that states its point.

## Everyone can use it

- **Contrast.** Text meets AA. A graphic or an edge that carries meaning is at least 3:1 against
  what it touches, in both schemes. No state rests on colour alone.
- **Forced colours.** Fills and shadows vanish, so what is chosen, ringed or banded has a real border
  or outline.
- **Large text.** At 320 px with a 24 px root nothing is clipped and the page never scrolls sideways.
  Measure a stage with `@container`, in the reader's own text size.
- **Keyboard and screen reader.** Sensible order, visible focus, a name for every control, one polite
  live region for the result. A slider is announced when it stops.
- **Chosen and off.** What is chosen has a lighter fill inside a ring, on a segment and on a field
  of the header alike. What can be dragged is the lightest thing on its control, in the dark too.
  What is off is fainter than anything live, and its words still meet AA.
- **Without JavaScript** the text is whole and nothing looks pressable. Controls ship `disabled` and
  are hidden with `@media (scripting: none)`.
- **Paper.** Light colours, no controls, every source open, each chapter on a new sheet.

## Before calling a stage done

Look at 320, 390 and 1440 px, light and dark, then at large text, forced colours, reduced motion and
no JavaScript. Then squint: one thing on the stage is clearly the most important.
