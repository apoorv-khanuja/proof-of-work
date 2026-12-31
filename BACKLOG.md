# Backlog

Things to keep track of. Newest at the bottom.

- TODO(apoorv): set up hosting and connect the domain, `pow.orangepillnomad.com`. Notes in `docs/deploy.md`.
- TODO(apoorv): add the Archives card on orangepillnomad.com once `pow.orangepillnomad.com` is live. Draft text in `docs/deploy.md`.
- TODO(apoorv): the sources panel of chapter 8 cites `docs/grid-model.md` in this repository without a link. Link it once the public repository has its final name, and let `LINK_PATHS` in `scripts/check.mjs` allow that one address.
- TODO(apoorv): only AI reviewers have read the page. Before it is linked from anywhere, hand it to one newcomer and one Bitcoiner, and watch where each stalls.
- TODO(apoorv): write a field note on orangepillnomad.com that introduces this page: why it exists and who it is for. By the owner's decision the page itself stays as it is, a tool that stands alone and carries no personal framing. Link the note to the subdomain once it is live.
- TODO(apoorv): decide how `main` is protected before the page goes live: a ruleset, or manual promotion. Both are set out under "Locking it down" in `docs/deploy.md`, with the account settings that only the owner can change.
- TODO(apoorv): once the Cloudflare Pages project has a name, keep its `pages.dev` address out of search engines. The header is in `docs/deploy.md`, under "Locking it down".
- TODO(apoorv): decide whether agents get a GitHub identity of their own. While agents commit under the owner's name, no rule can tell the two apart.
- TODO(apoorv): choose a contact for security reports. It goes in `site/.well-known/security.txt` with an `Expires:` date, and in `README.md` under "Reporting a security problem". A GitHub security advisory link needs no email address.

## For the owner to verify

- Chapter 1: SHA-256 is defined in FIPS 180-4, published by NIST, and the examples in `tests/unit/sha256.test.js` are NIST's. The claim comes from this repo's tests, which record no read date. nist.gov could not be opened from the machine it was built on, on 29 Dec 2026, and the page says the document was not re-read.
- Chapter 7, the Antminer S21 XP (270 TH/s, 3,645 W at the wall, 13.5 J/TH). The figures are the ones orangepillnomad.com uses, as of 6 Dec 2026. Bitmain's page could not be opened during this work: check it still says so. Chapter 8 also uses 13.5 J/TH.
- Chapter 7, the FutureBit Apollo III in ECO mode (10 TH/s, 150 W at the board, 15 J/TH, plus or minus 10%). Same source, same date. FutureBit's page could not be opened during this work: check it still says so.
- Chapter 6, the whitepaper's section 11 formula and tables (bitcoin.org), Meni Rosenfeld's "Analysis of Hashrate-Based Double Spending" (arXiv:1402.2009) and Grunspan and Perez-Marco's "Double spend races" (arXiv:1702.02867). The claims come from this repo's own code and `tests/unit/race.test.js`, which record no read date. The two arXiv records were checked by search on 29 Dec 2026 and their text was not opened. Neither site could be opened from the machine it was built on: check the table values, the titles, the dates and the journal.
- Chapter 8, FERC Order No. 842 (the 5% droop and the ±0.036 Hz deadband). Checked on 29 Dec 2026 against search summaries of the order and two interconnection agreements that quote it. The order's own text was not opened: read it and check both figures.

## Not yet tested

Everything below was out of reach of the machine the page was built on, which had one browser engine and no outside network. Each is worth a few minutes before the page goes live.

- Safari and Firefox. Every browser test ran in Chromium only.
- A real phone and a real tablet: touch dragging on the sliders and the miners' switch, and the stage heights with the browser's moving toolbars.
- A screen reader (VoiceOver, NVDA or TalkBack). Labels, live regions and focus order are covered by tests, but nobody has listened to them.
- The live path. Requests to mempool.space were blocked, so "Live" was only ever shown with a mocked answer. On the first real visit, check that chapters 2, 3, 4, 7 and 8 all show "Live" with the same block.
- A real deploy on Cloudflare Pages with `site/_headers` applied, and the 404 page at a deep path.
- Windows high contrast mode on a real machine. Forced colours were emulated only.
