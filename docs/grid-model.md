# The grid model

The model behind chapter 8, "The control room". The code is `site/js/lib/grid.js` (with
`site/js/lib/grid-rng.js` for random numbers) and the tests are `tests/unit/grid.test.js`. If this
file and the code disagree, one of them is wrong: fix both together.

Every number here is **Illustrative**. The grid is made up. The equations are standard, and the
parameter values are ordinary ones chosen by judgement, not measurements of a real system.

## What it is for

It lets a reader run a small grid with and without a shed of Bitcoin miners, and see three things:

1. A load that runs only on surplus power uses energy that would have been thrown away.
2. The same load left on at the wrong time burns extra gas and can leave the town short.
3. A load that can switch off in under a second can hold up the frequency after a fault.

It also shows the limits. Miners make no energy. Switching them off gives back only what they were
using, so it cannot mend a shortage the grid would have had without them.

One rule of the game to keep in view: **In this game nothing disconnects the miners but you.**

## What is simulated

Two time scales, kept apart.

- **Dispatch.** One Bitcoin difficulty period, 2,016 steps. Each step is one block, taken as exactly
  10 minutes, so the period is 14 days. (Real blocks arrive at random.)
- **Event.** One fault, 60 seconds long, solved in steps of 5 milliseconds.

Block 0 starts at midnight on a Monday, in solar time. Weather and demand are evaluated at the
middle of each block: hour h = ((t + 0.5) / 6) mod 24.

## Dispatch equations

### Wind

Wind speed v (m/s) is a mean-reverting (Ornstein-Uhlenbeck) process, stepped with its exact discrete
form. N is a fresh standard normal draw, dt = 1/6 h:

    a = exp(-dt / tau)
    v[i+1] = mean + a (v[i] - mean) + sd sqrt(1 - a^2) N

The first value is drawn from the long-run distribution (mean, sd). The process can go below zero,
which the power curve treats as calm.

One turbine's output as a share of its rating:

    s(v) = 0                                        v < cut-in, or v >= cut-out
    s(v) = (v^3 - cutin^3) / (rated^3 - cutin^3)    cut-in <= v < rated
    s(v) = 1                                        rated <= v < cut-out

A front takes time to cross a wind fleet, so fleet output is the average of s over 6 consecutive
speeds (one hour):

    wind[t] = capacity * (s(v[t]) + ... + s(v[t+5])) / 6

### Sun

With n the day of the year, phi the latitude and h the solar hour:

    declination = 23.45 deg * sin(360 deg * (284 + n) / 365)
    hour angle  = 15 deg * (h - 12)
    sin(elevation) = sin(phi) sin(declination) + cos(phi) cos(declination) cos(hour angle)

Clear-sky sunlight on flat ground follows the Haurwitz model, 1098 sin(e) exp(-0.059 / sin(e)) W/m2.
Divided by 1,000 W/m2, the level at which panels are rated, and held at 1 or below:

    clear = min(1, 1.098 sin(e) exp(-0.059 / sin(e)))    when sin(e) > 0, else 0
    solar[t] = capacity * 0.85 * clear * clamp(c[t], 0.15, 1)

The 0.85 is a derate for heat, dirt, wiring and inverters. Average output comes to 19% of capacity.
The cloud factor c is another mean-reverting process, of the same form as the wind.

### Town demand

In MW, with hour distances measured around the clock (so 23:00 is two hours from 01:00):

    demand = 70 + 25 exp(-(h - 8)^2 / (2 * 2^2)) + 60 exp(-(h - 19)^2 / (2 * 3^2))

Saturday and Sunday are multiplied by 0.92. The change is blended in with a cosine from 00:00 to 06:00
on Saturday, and out again over the same hours on Monday (block 0 is one of those hours), so there is
no step at midnight. With s = (1 - cos(pi h / 6)) / 2, the factor is 1 - 0.08 s on Saturday morning
and 0.92 + 0.08 s on Monday morning.

A small mean-reverting noise term is then added, and the
result is held at zero or above. A full weekday runs from about 73 to 130 MW and averages about 94 MW
before noise.

### Gas and the energy balance

Gas is automatic. Each block it follows net load, inside its limits:

    net load = demand + miners - wind - solar
    lowest   = max(minimum, previous gas - ramp)
    highest  = min(capacity, previous gas + ramp)
    gas      = clamp(net load, lowest, highest)

    curtailed = max(0, gas - net load)
    unserved  = max(0, net load - gas)

So in every block:

    wind + solar + gas + unserved = demand + miners + curtailed

Gas fuel in MWh thermal is gas output in MWh electric times the heat rate. Before block 0 the gas
plant already sits at the output the first block needs without miners.

Here "miners" is the load they were actually served.

**Who goes short.** In this game nothing disconnects the miners but you. A miner load that is on is
served in full while feeders in the town go dark, as if the shed were on its own line and ignored the
operator. That is the worst case, and it is the only reason "always on" can hurt the town here: the
largest shortage in 2,000 `always` runs is 15.2 MW, less than the miners' own 20 MW.

With the option `shedMinersFirst: true` the shortfall is taken from the miners first:

    miners cut = min(miners wanted, shortfall)
    unserved   = shortfall - miners cut

A real operator with a switch on the shed would do this. Energy the miners are not served earns nothing,
costs nothing, and is counted in `minerShedMwh`.

"Curtailed" means wind and solar. With the default sizes, gas never makes more than the load can take
(a test checks this). With other sizes, such as a ramp limit below the miners' own load, a little
surplus gas could be counted there too.

### Price

One marginal price per block, in sats per kWh. These are game parameters, not market data. `priceKind`
names the case.

| Block | `priceKind` | Sats per kWh | From |
|---|---|---|---|
| Something is curtailed | `surplus` | 0 | another kWh would cost nothing |
| Gas is on the margin | `gas` | 70 | heat rate 2.5 x fuel 28 |
| Miners are cut, the town is not (`shedMinersFirst` only) | `minersShed` | 100 | the larger of the gas price and what the miners earn |
| The town is short | `penalty` | 5,000 | a penalty, not a price |

The 5,000 is a penalty for harming the town. Nobody is meant to pay it, and it is not an estimate of
what an outage costs. Quantities under 1 watt count as zero for this rule. Gas has one price because
every gas unit has the same heat rate. No bitcoin price appears anywhere.

### Miners

A shed of 20 MW, all on or all off, with no delay at this time scale.

    sats earned = kWh served x sats per kWh earned
    power cost  = kWh served x the block's marginal price

`minerSats` is income before the cost of power. `minerPowerCostSats` is kept beside it, so the
interface can show either or both. The cost includes the penalty in blocks where the town is short;
`minerPenaltySats` is that part on its own.

### Strategies

- `never`: no miners. The baseline.
- `always`: miners on in every block.
- `strike(x)`: on when the block's price, with the miners' own load already counted, is below x. It
  looks only at the coming block and needs no forecast beyond it.
- `manual(flips)`: replays a list of `{ t, on }` flips. Off until the first one.

A strike between 0 and 70 means "surplus only", and every value in that range acts the same. Because
the shed is all or nothing, it stays off when the surplus is less than 20 MW, and that part is still
curtailed. A strike above 70 also runs on gas.

A strike equal to what the miners earn (100 by default) is the most profitable rule: it runs in every
block where a kWh earns more than it costs, and in no other.

### Where the miners' energy came from

Weather and demand are the same in every run of a scenario, so subtracting the baseline's balance
from a run's balance gives an identity. It is true by construction, so it is bookkeeping and not
evidence for the model:

    miner energy = (curtailed, baseline - run) + (gas, run - baseline) + (unserved, run - baseline)

`compareRuns` returns the three parts, and the first as a share of the miners' energy.

**Block by block.** `minerSources(without, withMiners)` makes the same split in MW for one block:

    spare      = curtailed without - curtailed with      power that would have been thrown away
    extra gas  = gas with - gas without
    from town  = unserved with - unserved without

Live, pass `preview(scenario, state).off` as `without` and the `result` of `stepDispatch` from that same
state as `withMiners`. Both start from the same gas output, so no part is negative, and the parts add up
to `minerMw`. The result of `stepDispatch` is not enough alone, because it does not say what would have
been curtailed. The same block of a `never` run can also be used as `without`. Its gas plant has a
different past, so the split can differ in blocks where the ramp limit binds, and just after a switch
a part can be negative.

Do not read "nothing is curtailed" as "the miners are burning gas". With miners always on, in 12% of the
blocks where nothing is curtailed part of their power is still spare, 45% of it on average. The price
in those blocks is the gas price, because the last kWh is gas.

## The fault

Part of the wind fleet, delivering 25 MW, trips at the end of the event block.

**Which block.** One that meets all of these:

1. Wind is at least 50 MW, twice the loss.
2. Wind, solar and gas at its minimum add up to more than the town and the miners together.
3. Of the blocks that qualify, it has the least left over.

The middle half of the period is searched first, then the whole period. If no block fits, the weather
is discarded and drawn again from new random streams, up to 10 times (`redraws` counts them). That
happens in 1 of the first 2,000 seeds. After that `event` is null.

**What this makes true.** Rule 2 means there is a surplus with the miners running, so the price is 0
and a surplus-only rule has the miners on when the fault comes, in every seed. Gas is at its minimum
and little is being curtailed: 0.3 MW with the miners on in the median seed, under 1.3 MW in nine
seeds of ten, and 18 MW at most. It is also the kindest moment for miners to help. At a calm evening
peak they should already be off, and would have nothing to give.

**No foresight.** The event block itself is untouched, so nothing in the data or in `preview` gives
the fault away. Wind is lower by 25 MW (never below zero) in the 6 blocks after it, one hour.

## Event equations

The whole grid is one spinning mass. x is the frequency deviation in per unit, x = (f - f0) / f0, and
powers in MW are divided by the system base S:

    dx/dt = (net MW / S) / (2H)
    net MW = -loss + governor - wind cut + miners off + town shed - D (town demand - town shed) x

Before the fault the miners draw `minerLoadMw`, by default the full 20 MW, and gas is at the output the
balance needs:

    gas before = clamp(town demand + miners - wind - solar, gas minimum, gas capacity)

The governors of the gas units already running add output in proportion to the deviation, through one
lag. Units that are stopped cannot help within a minute, so "gas online" (70 MW) stands in both places
where a bigger plant would help: the droop and the ceiling.

    wanted = clamp(-(x / R) * gas online, gas minimum - gas before, gas online - gas before)
    d(governor)/dt = (wanted - governor) / Tg

Gas online is never taken as less than gas before the fault, or more than the plant's capacity.

Wind that is still connected turns down when the frequency is too high, and never up:

    wind left   = wind before - loss
    rating left = wind capacity * wind left / wind before
    wanted cut  = clamp((x - deadband) / Rw * rating left, 0, wind left)
    d(wind cut)/dt = (wanted cut - wind cut) / Tw

The droop of 5% and deadband of 0.036 Hz are the settings the United States requires of new generators
under FERC Order No. 842 (2018), which covers wind and solar as well as spinning plant. They are used
here as a representative setting. This grid is made up and is not under anyone's rules.

All three equations are stepped with the explicit Euler method. Cutting the step to a quarter moves the
lowest frequency by less than 0.005 Hz (tested).

Relays:

- **Miners.** When f reaches 59.8 Hz the trip is started and cannot be recalled. The whole load is off
  0.25 s later. Without the response, they stay on throughout.
- **Town feeders** (under-frequency load shedding). At 59.3, 58.9 and 58.5 Hz, if f stays at or below
  the level for 0.2 s, that stage cuts 5%, 10% and 10% of the town's demand. The timer starts again
  if f recovers first. Load that is cut no longer damps. Nothing is reconnected in the 60 seconds.

Two checks can be done by hand, and the tests do both:

- First slope: -(25 / 160) x 60 / (2 x 5) = -0.94 Hz per second.
- Final value, before any relay limit: -loss left / (gas online / R + D x demand) x 60 Hz. With the
  miners off 5 MW is left, and with about 90 MW of town demand that is
  -5 / (1,400 + 90) x 60 = -0.20 Hz, so about 59.80 Hz. The grid is then stable but not back at 60 Hz.
  Returning it to 60 Hz is a slower control that is not modelled.

**The governor.** With the miners staying on, gas adds up to 18 MW within a few seconds, well inside
the 50 MW the two units have to spare. That is still brisk. Limiting it to 10 MW in seed 1 leaves the
case with the miners' response almost unchanged (59.52 Hz) and makes the case without it worse
(58.50 Hz), so the speed of the gas plant does not favour the miners.

**Primary response is not the ramp rate.** Primary response is the automatic push from the governors in
the first seconds, set by droop, headroom and how fast the fuel valve and turbine act. The
dispatch ramp, 28 MW in 10 minutes, is how fast the plant is moved to a new operating point. They are
separate limits and separate parameters.

## Parameters

All Illustrative. Names are the keys of `DEFAULTS` in the code.

| Name | Value | Unit | Why |
|---|---|---|---|
| `steps` | 2,016 | blocks | One difficulty period |
| `stepHours` | 1/6 | h | Ten minutes, Bitcoin's target spacing |
| `windCapacityMw` | 90 | MW | With solar, enough to exceed demand on windy nights and sunny days |
| `windMeanMs` | 8 | m/s | A good onshore site at hub height |
| `windSdMs` | 3 | m/s | Gives both calms and full output within two weeks |
| `windTauHours` | 15 | h | Weather that changes over most of a day |
| `windCutInMs`, `windRatedMs`, `windCutOutMs` | 3, 12, 25 | m/s | Common turbine figures |
| `windSpreadSteps` | 6 | blocks | About an hour for a front to cross the fleet |
| `solarCapacityMw` | 60 | MW | Smaller than wind, enough for midday surplus |
| `solarDerate` | 0.85 | share | Heat, dirt, wiring and inverter losses |
| `latitudeDeg` | 35 | degrees | Mid-latitude |
| `dayOfYear` | 100 | day | Spring: mild demand, decent sun, a typical season for surplus |
| `cloudMean`, `cloudSd` | 0.75, 0.25 | share | Mostly fair with some dull days |
| `cloudTauHours` | 6 | h | Cloud that lasts for part of a day |
| `cloudFloor` | 0.15 | share | Diffuse light under thick cloud |
| `demandBaseMw` | 70 | MW | Night-time load of the town, in effect a small city |
| `demandMorningMw`, `demandMorningHour`, `demandMorningWidthHours` | 25, 8, 2 | MW, h, h | Morning peak |
| `demandEveningMw`, `demandEveningHour`, `demandEveningWidthHours` | 60, 19, 3 | MW, h, h | Evening peak, after most of the sun has gone |
| `weekendFactor` | 0.92 | - | Quieter weekends |
| `demandNoiseSdMw`, `demandNoiseTauHours` | 1.5, 2 | MW, h | Small wander |
| `gasCapacityMw` | 140 | MW | Covers the town's peak (about 130 MW plus noise) with no wind or sun, and little more |
| `gasMinMw` | 20 | MW | Two 35 MW units always running, at no less than 10 MW each. See below |
| `gasRampMwPerStep` | 28 | MW per 10 min | 2% of capacity a minute |
| `gasHeatRate` | 2.5 | MWh thermal per MWh electric | 40% efficient |
| `gasFuelSatsPerKwhThermal` | 28 | sats per kWh thermal | Puts gas power at 70 sats per kWh |
| `minerMw` | 20 | MW | 14% of gas capacity, about a fifth of average demand |
| `minerSatsPerKwh` | 100 | sats per kWh | Placeholder. The interface supplies its own |
| `shedMinersFirst` | false | - | In this game nothing disconnects the miners but you |
| `surplusSatsPerKwh` | 0 | sats per kWh | Curtailed power is worth nothing |
| `unservedPenaltySatsPerKwh` | 5,000 | sats per kWh | A penalty, not a price. Far above any fuel cost. The old name `scarcitySatsPerKwh` still works |
| `eventLossMw` | 25 | MW | One collector line or cluster, a little more than the miners |
| `eventOutageSteps` | 6 | blocks | Back in an hour |
| `gasOnlineMw` | 70 | MW | The two units running when the fault comes |
| `nominalHz` | 60 | Hz | North American nominal frequency |
| `baseMva` | 160 | MVA | All four gas generators: 140 MW at 0.875 power factor. A base for the sums, not what is running |
| `inertiaS` | 5 | s | 800 MW·s of stored energy on the base above, about half from the two units and half from condensers. See below |
| `loadDamping` | 1 | % per % | Town load falls 1% for each 1% of frequency. Miners: none, their supplies draw constant power |
| `droop` | 0.05 | per unit | The usual 5%, on gas online |
| `governorTauS` | 2 | s | One lag for valve and turbine |
| `windDroop` | 0.05 | per unit | Representative, see Event equations. On the rating still connected |
| `windDeadbandHz` | 0.036 | Hz | Representative, see Event equations |
| `windResponseTauS` | 0.5 | s | Judgement: blade pitch and converter act within about a second |
| `minerTripHz` | 59.8 | Hz | Below everyday wander, above the first feeder stage |
| `minerTripDelayS` | 0.25 | s | About 0.15 s for a relay to measure and confirm the frequency, about 0.1 s for a breaker to open. No orderly shutdown |
| `uflsHz` | 59.3, 58.9, 58.5 | Hz | Staged shedding in the range used on 60 Hz systems |
| `uflsShare` | 5, 10, 10 | % of town demand | Small first stage, then larger |
| `uflsDelayS` | 0.2 | s | Relay and breaker time |
| `eventSeconds`, `eventStepS`, `eventSampleS` | 60, 0.005, 0.05 | s | Length, integration step, spacing of the returned trace |

**The gas plant.** Four 35 MW units of the aeroderivative kind: jet-engine turbines, light, quick to
start and able to run at part load.

- Two units are always running, at 10 MW or more each. That is the 20 MW minimum, 29% of their rating.
  Aeroderivative units can typically go down to somewhere between 25% and 50%, so this is near
  the low end of the range.
- The other two start as load rises. Units of this kind typically reach full load in about ten minutes, one
  block, so the dispatch model lets the plant go to 140 MW within its ramp limit and does not count
  starts. That is a simplification.
- When the fault comes the plant is at its minimum, so only two units are running: 70 MW of
  droop response and 50 MW of headroom. This is by the choice of block, in every seed.
- **Synchronous condensers** make up the rest of the spinning mass. A condenser is a generator with no
  engine behind it, kept turning by the grid itself. It adds inertia but no power.

Stored energy is H x S = 5 s x 160 MVA = 800 MW·s. The two running units are 80 MVA. At 5 s on
their own rating, within the textbook range of about 2.5 to 6 s for two-pole thermal units, they hold
400 MW·s. The condensers hold the other 400. Light turbines may well hold less, and then
the condensers have to hold more.

Judgement, not data: the choice of this plant, 5 s for its units, and that the grid's owner has paid for
condensers. The power the condensers draw is left out. Without them H is 2.5 s, and the miners'
response only just works: see Sensitivity.

**Overrides.** A value that is not a number, is out of range (zero or negative inertia, base, droop or
time constants, for example), or does not fit with the others (a gas minimum above capacity, a time
step too long for the inertia) is replaced by the default. Its name is listed in
`scenario.rejected`. The allowed ranges are `RANGES` and `AGREE` in the code.

## Where the surplus comes from

Without miners, something is curtailed in 23% of blocks (median; 13% to 34% from the 10th to the 90th
percentile). Wind and sun do not make all of that on their own. Gas holds 20 MW of the load at all
times, and wind and sun are what gets turned down to make room.

| Gas minimum | Blocks with surplus, median |
|---|---|
| 0 MW | 12% |
| 20 MW (default) | 23% |
| 40 MW | 41% |

So part of the wasted energy is wind and sun displaced by a plant that cannot turn down further. A more
flexible plant would waste less in the first place. Storage would compete with miners for what is
left, and could give it back at the evening peak, which miners cannot do.

## What comes out

Medians over seeds 1 to 2,000, with the 10th to 90th percentile in brackets.

| | `never` | `strike(35)`, surplus only | `strike(100)`, most profitable | `always` |
|---|---|---|---|---|
| Curtailed, MWh | 1,912 (856 to 3,120) | 1,095 (503 to 1,759) | 765 (273 to 1,394) | 765 (273 to 1,394) |
| Gas, MWh electric | 17,682 (15,334 to 20,138) | same as `never` | 23,099 (20,276 to 26,062) | 23,187 (20,324 to 26,178) |
| Unserved, MWh | 0 | 0 | 0 | 25 (2 to 58) |
| Blocks with unserved | 0 | 0 | 0 | 33 (8 to 66) |
| Miner energy, MWh | 0 | 820 (347 to 1,380) | 6,610 (6,500 to 6,693) | 6,720 |
| Earned, million sats | 0 | 82 (35 to 138) | 661 (650 to 669) | 672 |
| Power cost, million sats | 0 | 0 | 405 (368 to 435) | 952 (534 to 1,507), of which penalty 550 (133 to 1,100) |
| Share of miner energy from curtailment | - | 100% | 17% (9 to 27) | 17% (9 to 27) |
| Switches | 0 | 24 (14 to 36) | 6 (2 to 12) | 0 |

With `shedMinersFirst: true` the first three columns do not change, because those miners are never on
in a shortage. `always` becomes:

| | `always`, miners cut first |
|---|---|
| Curtailed and gas | as above |
| Unserved, MWh | 0 in every seed |
| Taken from the miners, MWh | 25 (2 to 58) |
| Miner energy, MWh | 6,695 (6,662 to 6,718) |
| Earned, million sats | 669 (666 to 672) |
| Power cost, million sats | 414 (374 to 447), no penalty |

Things to be careful with when telling the story:

- **`always` curtails the least, not `strike`.** Miners that never stop also catch the surpluses
  smaller than their own load. The price is extra gas and, in most seeds, a town left short.
- **"Miners running at a profit" and "miners running on surplus" are different rules.** At 100 sats
  per kWh earned and 70 for gas, a miner profits by running on gas. That is `strike(100)`: no
  shortage, but more than four fifths of its energy is extra gas, about 5,400 MWh.
- **`always` causes a shortage in most seeds, not all.** 1,941 of 2,000. The rest have no calm
  evening peak. And it does so only because nothing disconnects the miners.
- **The town is never short without miners.** The gas plant was sized to cover it.
  Set `gasCapacityMw` to 100 with seed 1 and the town is short by 506 MWh with no miners at all.
  Surplus-only miners leave that exactly as it was, because they were already off. They cannot fill
  it. Miners left on raise it to 1,502 MWh.
- **The gas ramp limit almost never binds with these values** (5 blocks in all of the 2,000 `never`
  runs, 461 in `always`, out of about 4 million each). Gas is slow in the event, where seconds matter,
  not from one block to the next.

Worked examples (a test pins these figures). Seed 1:

| | `never` | `strike(35)` | `strike(100)` | `always` |
|---|---|---|---|---|
| Curtailed, MWh | 2,439 | 1,449 | 1,178 | 1,178 |
| Gas, MWh electric | 17,880 | 17,880 | 23,136 | 23,291 |
| Unserved, MWh (blocks) | 0 | 0 | 0 | 48 (61) |
| Miner energy, MWh | 0 | 990 | 6,517 | 6,720 |
| Earned, million sats | 0 | 99 | 652 | 672 |

Seed 147:

| | `never` | `strike(35)` | `strike(100)` | `always` |
|---|---|---|---|---|
| Curtailed, MWh | 1,869 | 1,052 | 639 | 639 |
| Gas, MWh electric | 17,699 | 17,699 | 22,986 | 23,135 |
| Unserved, MWh (blocks) | 0 | 0 | 0 | 54 (61) |
| Miner energy, MWh | 0 | 817 | 6,517 | 6,720 |
| Earned, million sats | 0 | 82 | 652 | 672 |

The event:

| | Seed 1, miners respond | Seed 1, stay on | Seed 147, miners respond | Seed 147, stay on |
|---|---|---|---|---|
| Lowest frequency | 59.52 Hz at 1.3 s | 58.83 Hz at 1.7 s | 59.52 Hz at 1.3 s | 58.79 Hz at 2.1 s |
| Town cut off | none | 13.5 MW (two stages) | none | 10.6 MW (two stages) |
| After 60 s | 59.80 Hz | 59.53 Hz | 59.80 Hz | 59.41 Hz |

Over 2,000 seeds the lowest frequency is 59.52 to 59.53 Hz with the response and 58.77 to 58.85 Hz
without. No feeder is cut in the first case, and two stages are cut in every seed in the second.
The spread is small because the fault is always the same size, so these seeds are not 2,000
independent tests of the claim. The next section is the better test.

## Sensitivity

A slower trip, less spinning mass or a bigger fault, and feeders are cut anyway.

All runs are seed 1, changing one thing at a time from the defaults (delay 0.25 s, H 5 s, loss 25 MW).
Each cell gives the lowest frequency and the town load cut. The tipping delay is the longest the
miners can take with nobody cut, found by `tippingDelayS`.

| Miner delay, s | Miners respond | Highest frequency afterwards |
|---|---|---|
| 0 | 59.65 Hz, none | never above 60 |
| 0.1 | 59.61 Hz, none | never above 60 |
| 0.25 (default) | 59.52 Hz, none | never above 60 |
| 0.5 | 59.35 Hz, none | never above 60 |
| 0.6 | 59.28 Hz, 4.5 MW | 60.15 Hz |
| 1 | 59.03 Hz, 4.5 MW | 60.21 Hz |
| 1.5 | 58.83 Hz, 13.5 MW | 60.65 Hz |
| 2 | 58.83 Hz, 13.5 MW | 60.70 Hz |

| H, s | Miners respond | Miners stay on | Tipping delay, s |
|---|---|---|---|
| 2 | 59.21 Hz, 4.5 MW | 58.56 Hz, 13.5 MW | 0.19 |
| 2.5 (no condensers) | 59.31 Hz, none | 58.65 Hz, 13.5 MW | 0.25 |
| 3 | 59.38 Hz, none | 58.72 Hz, 13.5 MW | 0.32 |
| 4 | 59.47 Hz, none | 58.79 Hz, 13.5 MW | 0.44 |
| 5 (default) | 59.52 Hz, none | 58.83 Hz, 13.5 MW | 0.57 |
| 6 | 59.57 Hz, none | 58.85 Hz, 13.5 MW | 0.70 |

| Loss, MW | Miners respond | Miners stay on | Tipping delay, s |
|---|---|---|---|
| 22 | 59.60 Hz, none | 58.87 Hz, 13.5 MW | 0.69 |
| 24 | 59.56 Hz, none | 58.84 Hz, 13.5 MW | 0.61 |
| 25 (default) | 59.52 Hz, none | 58.83 Hz, 13.5 MW | 0.57 |
| 26 | 59.49 Hz, none | 58.82 Hz, 13.5 MW | 0.53 |
| 28 | 59.39 Hz, none | 58.77 Hz, 13.5 MW | 0.42 |
| 30 | 59.29 Hz, 4.5 MW | 58.70 Hz, 13.5 MW | 0.22 |
| 35 | 59.17 Hz, 4.5 MW | 58.48 Hz, 22.5 MW | none is fast enough |

At the default sizes the tipping delay is 0.57 s in 1,504 of 2,000 seeds and 0.56 s in the rest.
Without condensers there is no margin: feeders are cut despite the response in 15 of the 2,000 seeds.

**Too late is worse than useless in one way.** When the miners go after the feeders have already
been cut, the grid has too much power and the frequency climbs above 60 Hz. Gas is already near its minimum,
so the wind has to turn down. With a 2 s delay the peak is 60.59 to 60.83 Hz over 2,000
seeds. Without the wind's response it would be 64 to 67 Hz, which no real grid would reach, because plant
would disconnect first. **There is still no over-frequency tripping of plant in this model**, so
treat any peak as a sign of trouble and not as a forecast.

**The contrast also depends on where the first feeder stage sits.** With no feeder relays at all and
the miners staying on, seed 1 would bottom out at 58.42 Hz and settle by itself. With a first stage at 59.0,
58.9 or 58.5 Hz (and the others 0.4 and 0.8 Hz below it) feeders are still cut in seed 1 when the miners
stay on. At 58.4 Hz they are not, and the miners' response would then save nothing but a deeper dip.
Over 2,000 seeds a first stage at 58.5 Hz cuts in all of them, and one at 58.4 Hz in 177.

## What this model does and does not support

For whoever writes the page. Within this model, and for these parameter values, it supports:

- Miners that run only on surplus add no gas and cause no shortage.
- The most profitable rule at the default income burns more gas than having no miners.
- Miners that are always on add gas, and leave the town short in most periods if nothing cuts them.
- A fast enough trip can avoid the first stage of feeder cuts for this fault.

It does not support:

- That miners lower emissions. The best case here is no change in gas burned.
- That miners stabilise a grid in general. This is one fault, picked at a moment when they are running.
- That miners always prevent blackouts. See Sensitivity.
- That surplus-only mining is profitable. No capital or running cost is modelled, and the shed runs
  about an eighth of the time.
- That only miners can do this. A battery or any load that can be interrupted could.

## Simplified or left out

**The grid**

- One bus. No lines, congestion, losses, voltage or reactive power.
- No neighbours, no battery and no hydro. Each would soak up surplus or cover peaks, and leave less
  for miners to do.
- The gas plant is one block of power. Its units start and stop as needed with no cost, delay or fuel
  of their own beyond the ramp limit, and there is no unit commitment. Its efficiency is constant,
  while a real plant is less efficient at part load, so fuel at low output is understated,
  most of all for units idling at 10 MW. Differences between runs are affected less.
- No reserve requirement. A real operator would hold spare capacity and pay for it.
- Gas follows the actual net load of each block, with no forecast error.
- Wind, cloud and demand are independent, and there is no daily pattern in the wind.
- Solar panels lie flat. Heat and inverter losses are one fixed derate, not a function of the weather.
- No emissions figure. Gas burned is the figure to look at.

**The event**

- One frequency for the whole grid, no swings between machines, no generator tripping on low
  frequency or fast change.
- Governor response has no deadband and one lag. Real turbines have both a deadband and several lags.
- The two running units stay the only ones for the whole 60 seconds.
- Nothing brings the frequency back to 60 Hz.
- No plant trips on high frequency.
- Wind responds only to high frequency, and solar not at all. Modern inverters can also push up, if some
  output is held back.
  The fault is picked where little is being curtailed, so little would usually be on hand.
- The wind lost is assumed to have been fully delivered.
- Before the fault, gas is at the output the balance needs, whatever happened in earlier blocks.
- Miners that stay on give the same trace as no miners at all here, by construction: gas is at its minimum
  either way and their load does not change with frequency. So the gain is over a grid whose miners do
  nothing, and equally over a grid without them. This ignores the extra wind a grid without miners
  would be curtailing, which could respond if set up to.
- Feeders cut in the event are not added to the period's unserved energy.
- By default the event has the full shed running when the fault comes. That is true of a surplus-only
  rule by the choice of block. It may not be true of the reader: if their miners are off at the event
  block, pass `minerLoadMw: 0`.

**The miners**

- No limit or wear from cycling. Surplus-only running flips the shed about 24 times in two weeks
  (median), counted in `minerSwitches`. Switching on in the first block is not counted.
- No warm-up, cooling load, or base load for fans and controls.
- Income is a flat rate per kWh. No pool payout variance, fees, difficulty change or bitcoin price.
- No hardware or building cost, so income is not profit. A shed that runs an eighth of the time
  still has to pay for itself all of the time. The model does not test whether it can.
- No payment for reserve or frequency service.

## Using the engine

Everything is plain data and pure functions. The same seed gives the same result. Different browsers
may differ in the last digits of `Math.sin`, `Math.exp` and `Math.log`.

- `createScenario({ seed, minerSatsPerKwh, ...overrides })` returns
  `{ seed, params, windMw[], solarMw[], demandMw[], event, redraws, rejected }`. `event` is `{ block, lossMw, outageSteps, windBeforeMw }`, or null when no
  block fits.
- `initialState(scenario)` returns `{ t, gasMw, minersOn, totals }`.
- `preview(scenario, state)` returns `{ off, on }`, the coming block both ways, or null at the end.
- `stepDispatch(scenario, state, { minersOn })` returns `{ state, result }`. It changes neither input.
  `isOver(scenario, state)` says when to stop.
- `runPeriod(scenario, strategy)` returns `{ steps, totals }`. A strategy is any function of
  `{ t, scenario, state, preview }` that returns true or false.
- `compareRuns(baselineTotals, runTotals)` returns
  `{ fromCurtailmentMwh, fromGasMwh, fromTownMwh, shareFromCurtailment }`. For a comparison part way
  through, step the baseline to the same block.
- `minerSources(without, withMiners)` returns `{ spareMw, extraGasMw, fromTownMw }` for one block. See
  "Block by block" above for what to pass.
- `tippingDelayS(scenario, { minerLoadMw, lossMw, maxDelayS })` returns the longest miner delay, to
  0.01 s, that cuts nobody. It returns null when even an instant trip is too late (or there is no fault), and
  `maxDelayS` (default 5) when nobody is cut even then. It runs about ten events, so call it once per
  change and not once per frame.
- `runEvent(scenario, { minersRespond, minerLoadMw, minerTripDelayS, lossMw })` returns
  `{ block, minersRespond, before, lossMw, minerTripDelayS, trace, trips, nadirHz, nadirS, peakHz, peakS, endHz, townShedMw, initialHzPerS }`,
  or null when there is no fault. `trace` holds the equal-length arrays `timeS`, `hz`, `governorMw`,
  `minersOffMw`, `townShedMw` and `windCutMw`. `peakHz` is the highest frequency, 60 if it never rises
  above that. `trips` lists `{ timeS, what: "miners" | "town", mw }`. Every option
  may be left out, applies to that call only, and is ignored if it is not a number from zero up.
  `lossMw` is held to the wind being made at the time.

- `hasFullShift(scenario, days = 3)` says whether each of the first days has power to spare and an
  evening that can go wrong, and `SHIFT_SEEDS` lists the seeds that pass. See the next section.

A block result is `{ t, windMw, solarMw, demandMw, minerMw, minerShedMw, gasMw, curtailedMw,
unservedMw, priceSatsPerKwh, priceKind, headroomMw }`. `minerMw` is what the miners were served. `headroomMw` is how much more gas could have given in that block.

Totals are `demandMwh`, `windMwh`, `solarMwh`, `gasMwh`, `gasFuelMwhThermal`, `curtailedMwh`,
`unservedMwh`, `unservedBlocks`, `minerMwh`, `minerShedMwh`, `minerSats`, `minerPowerCostSats`,
`minerPenaltySats` and `minerSwitches`.
`windMwh` and `solarMwh` are what was available, before curtailment.

### The weather the game offers

The reader plays the first three days by hand, so each of them should have something to do. A seed is
offered only when, in each of the first three days:

- at least half the miners' power (10 MW) goes to waste for 2 hours or more without miners,
- all of it (20 MW) goes to waste for half an hour or more without miners, and
- the town is short for half an hour or more with miners that never stop.

Weather lasts for most of a day in this model, so few seeds do all three on three days running: 14 of
the seeds from 1 to 400,000 (`SHIFT_SEEDS_SEARCHED`). The search takes minutes, so it was done once and
the list is kept in the code. A unit test checks every seed on it. The page opens on seed 133298.

This is a choice of weather, not a result. The days on show are richer in both waste and shortage than
a typical three days, and nothing should be read into how often either happens in them.

## References

- FERC Order No. 842, *Essential Reliability Services and the Evolving Bulk-Power System: Primary
  Frequency Response*, 162 FERC ¶ 61,128, published in the Federal Register on 6 March 2018 (83 FR 9636). It requires new generating
  facilities, synchronous and non-synchronous, to be able to give primary frequency response with a
  droop of at most 5% and a deadband of ±0.036 Hz. Checked by search on 29 Dec 2026 against the
  order's summary and two interconnection agreements that quote it; the order's full text was not
  opened.
- P. Kundur, *Power System Stability and Control*, McGraw-Hill, 1994. The swing equation, droop, load
  damping and under-frequency load shedding are textbook material covered there.
- B. Haurwitz, "Insolation in Relation to Cloudiness and Cloud Density", *Journal of Meteorology*,
  vol. 2, pp. 154-166, 1945. The formula and its constants were checked against the `haurwitz`
  function in the pvlib-python source, not against the paper.
