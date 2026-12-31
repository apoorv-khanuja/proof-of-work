# Decisions

Choices made without asking, newest last. Each one can be reversed.

1. **Name and shape.** "Understanding proof of work", one long page with eight chapters, as a sibling of Understanding BIPs. A playable explainer, with a control room game as its last chapter.
2. **No build step beyond joining HTML.** Plain ES modules, hand-written CSS, no dependencies. An archive on its own subdomain is simpler to keep honest when what is in the repo is what ships. Understanding BIPs set the precedent of a self-contained archive.
3. **Brand.** Colours, Inter and Unbounded, the glass look and the favicon come from orangepillnomad.com so the subdomain reads as family. The layout is its own: one calm column and one stage per chapter.
4. **Strict CSP, same as orangepillnomad.com**, plus `worker-src 'self'` for the miner. `form-action` is `'none'` because the page has no forms that submit.
5. **Light by default, dark by system setting.** No theme toggle, same as orangepillnomad.com.
6. **Prices in sats per kWh.** The energy chapter and the game never need a dollar price for bitcoin, so the page never shows one.
7. **mempool.space is optional.** Live figures are fetched in the reader's browser and checked there: the header must hash to the block's own hash and meet its target, and a tip older than the saved one, further ahead than time allows, or more than 24 hours behind or 2 hours ahead of the reader's clock, is refused. Offline, or when a check fails, the page uses a saved header from block 982,078 and labels it "Snapshot".
8. **Chapter order.** Hash, header, target, mine, retarget, what the work buys, energy, control room. Security comes before energy so the last two chapters run from watts straight into the grid.
9. **Hosting is the owner's to set up.** The repo is ready for Cloudflare Pages with `site/` as the output folder. The domain is decision 17.
10. **One idea per stage, eight things at most.** After a whole-page design review every stage was cut to one input, one picture, one action, one sentence and at most three figures. Anything that explains "how" moved into "Numbers and sources".
11. **One mark for the run of zero bits.** The same band is drawn over the zero bits of every winning hash: the hero, block 0's header, the target, the reader's own mined block and the ending.
12. **The page follows one watt.** Chapter 7's sentence is "One watt for one second buys about N tries on this machine. A block takes about M.", computed from the slider and the block's difficulty, so the title is delivered by a number and not by a slogan.
13. **The control room is three steps.** Play three days by hand, pick a rule for the other eleven, then watch a fault. A first version played all 2,016 blocks in real time, which was too fast to learn from.
14. **The grid is made up and says so.** Two gas units online with synchronous condensers, wind and solar, a town, and 20 MW of miners. Wind backs off when frequency runs high, at the droop and deadband FERC Order No. 842 asks of new generators. Every parameter, with what is textbook range and what is judgement, is in `docs/grid-model.md`.
15. **No claims about whether mining is good.** The page says what the model shows and where it stops: miners make no energy, part of the spare power exists because the plant cannot turn down further, a battery would compete for it, and no power bill or equipment cost is counted, so sats earned are not profit.
16. **Machine figures come from orangepillnomad.com.** The two machines marked in chapter 7 use the figures and as-of date that site uses. A third was dropped because its source states no measurement point.
17. **The address is `https://pow.orangepillnomad.com`.** The owner's choice. The page names it in its canonical link, `og:url` and `og:image`, and so do `robots.txt` and `sitemap.xml`. `scripts/check.mjs` holds the one right answer in `SITE`.
18. **The code is open source.** The owner's choice. MIT for everything written here, in `LICENSE`. The two fonts keep their own licence, the SIL Open Font License.
