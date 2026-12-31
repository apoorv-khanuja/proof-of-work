# Understanding proof of work

From one watt to one block: a page that explains how Bitcoin turns electricity into a record nobody
can quietly rewrite, by letting you do it. Its address is
[pow.orangepillnomad.com](https://pow.orangepillnomad.com/), and it is part of
[Orange Pill Nomad](https://orangepillnomad.com/).

Eight short chapters go from one hash to a block header, a target, a miner in your browser, the
difficulty adjustment, the cost of an attack and the energy behind it. The last one is a small, made-up
power grid to run with miners on it. The hashes, the headers and the rules are Bitcoin's own, and each
chapter lists its numbers and sources.

## How it is built

Plain HTML, CSS and JavaScript, with no dependencies and no framework. What is in `site/` is what ships.
One script, `scripts/build.mjs`, joins `src/template.html` and `src/chapters/` into `site/index.html`.
The math is in `site/js/lib/`, with unit tests in `tests/unit/`, and each chapter's stage is one module
in `site/js/labs/`. You need Node 22 or newer and nothing to install:

```
npm run build    # write site/index.html
npm run serve    # http://127.0.0.1:4173/ with the security headers
npm test         # unit tests
npm run check    # the rules for what ships
npm run e2e      # browser tests; needs Playwright and Chromium on your machine
```

The page was built with AI agents under human direction. `docs/night-shift.html` is the build report
and `docs/playbook.md` is the method.

## What it promises

- No trackers, no cookies, no third-party scripts or fonts, and nothing stored in your browser.
- One outside request, to the public mempool.space API for the latest block. Without it the page uses a
  saved block and says so.
- Strict security headers, in `site/_headers`: only the page's own files run.
- Every number is computed in front of you, cited with a date, or labelled as illustrative.

## Changing it

Read `CONTRIBUTING.md` first. `docs/design.md` holds the design rules, `docs/grid-model.md` the grid's
model, `docs/deploy.md` the hosting notes, `DECISIONS.md` the choices made and `BACKLOG.md` what is open,
including the sources still to be checked.

## Reporting a security problem

TODO(apoorv): choose the contact for security reports and name it here.

## Licence

The code and the words are under the MIT licence, in `LICENSE`. The two fonts, Inter and Unbounded, keep
their own, the SIL Open Font License: see `site/fonts/OFL-Inter.txt` and `site/fonts/OFL-Unbounded.txt`.
