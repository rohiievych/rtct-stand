# rtct-stand

Deterministic simulation stand for the RTCT (random time challenge tokens) dissertation.
TypeScript only; the computational core has no runtime dependencies (Node.js >= 22 runs `.ts` directly).

## What it computes

* `src/params.ts` — calibration and every closed-form expression the dissertation uses; the reference
  design point is derived, never typed in.
* `src/pool.ts`, `src/minpool.ts` — adversary pool of unit channels (earliest-deadline allocation,
  sequential + parallel phase per (2.5)), two answer policies (full service, "grey zone": answer only
  when the next miss would be the j*-th in a row) and the search for the minimal channel count.
* `src/network.ts` — XOR-metric overlay with a victim routing table; eclipse scenario; defences:
  none, one-time PoW at entry, periodic re-check, RTCT resident stream, resident stream at equal
  honest cost, hybrid RTCT (resident + event checks).
* `src/shared/` — shared check (the Sybil-resistance concept of 2026-12-09): one beacon pulse checks every identity
  of a scope at the same moment.
  * `pulse.ts` — the adversary's server at a pulse: σ = 0 (no state transfer, fluid earliest-deadline) and σ = 1
    (state transfer between channels, McNaughton wrap-around).
  * `scope.ts` — a check scope over time: beacon pulses, the j* eviction rule, the influence quota (passed checks in
    the window t_mat, FIFO), four voting rules (one identity one vote, quota; independent or shared schedule), the
    verifier committee drawn by sortition (by quota or by identity), adversary strategies (fixed set, grey-zone
    rotation, maximal split, all identities, eviction and re-entry), honest churn (Weibull sessions) and the rule for
    the quota on eviction (`reset`, default, or `keep`).
  * `eclipse.ts` — eclipse of V victims in an XOR overlay under an independent, a local or a global check scope.
  * `minshared.ts` — minimal channel count for a scope; `stats.ts` — Clopper–Pearson and Garwood intervals.
* `src/experiments/` — one experiment per falsifiable prediction (Results 1–3) plus `self-check`; the shared-check
  series is in `shared.ts`, `shared-design.ts` and `shared-attacks.ts`.

## Running

```sh
npm install                                   # TypeScript, only needed for the UI build / typecheck
node src/run.ts self-check --seed 20261206    # 5 checks against closed forms, tolerance 3 %
node src/run.ts all --seed 20261206           # all experiments, ~10 min
node src/run.ts <slug> --seed 20261210        # one experiment; slugs are listed in src/experiments/index.ts
node src/figures.ts && node src/figures-analytic.ts   # SVG figures of the 2026-12-06 series into figures/
node src/figures-shared.ts                    # SVG figures of the shared-check series (seed 20261210) into figures/
npm run ui                                    # build and serve the Ukrainian UI at http://localhost:8123/ui/
npm run ui:dev                                # the same UI with hot reload (Vite dev server)
```

Online: the workflow `.github/workflows/pages.yml` builds the UI on every push to `main` and publishes it to GitHub Pages at
https://rohiievych.github.io/rtct-stand/ui/ (the UI runs entirely in the browser; official run outputs are bundled).

## Reproducibility

* PRNG: xoshiro128** seeded via splitmix32, implemented here, so streams do not depend on the runtime.
* runId = `<slug>-<git hash 12>-<seed>`; a run from a dirty tree gets a `-dirty` suffix and is never cited.
* `runs/<runId>/manifest.json` stores parameters, seed, code hash, Node version and the SHA-256 of the
  canonical output; `output.json` holds the data. Figures read only run outputs and record their source
  runId in `figures/index.json`.
* Official runs: all 24 in `runs/` were made from the initial commit `fc3a82f6174f`. Series of 2026-12-06, seed `20261206`:
  `reference-point`, `self-check`, `schedule-comparison`, `deadline-ablation`, `complexity-ablation`, `false-positives`, `boot-delay`,
  `capacity-scaling`, `cost-decomposition`, `feasible-region`, `derivative-attacks`. Shared-check series, seed `20261210`:
  `shared-control`, `shared-vs-independent`, `hardware-advantage`, `quota-rotation`, `honest-majority`, `rental-on-demand`,
  `feasible-region-shared`, `beacon-skew`, `honest-churn-quota`, `eclipse-shared`, `quota-retention`, `hold-rent-handoff`,
  `committee-large`.

## Visual stand (UI)

Stack: React + Mantine (UI), Tabler icons, d3-zoom (camera), Observable Plot (charts), Vite (build). Sources in `src/ui/`.
Map overlays: title top left; legend and «До жертви» top right; the path of the opened group bottom left; zoom
control (−, scale, +, «Уся мережа») bottom right.

* **Topology view**: the overlay as a graph of groups with semantic zoom. A group is a prefix class of the 32-bit
  identifier space, one hexadecimal digit (4 bits, 16 subgroups) per level, i.e. the Kademlia prefix tree with chains of
  single children compressed (`src/ui/topology/hierarchy.ts`). Far away every group is one node of the graph and every
  edge is the bundle of overlay links between two groups (width proportional to the number of links, colour by the
  share of links leading to Sybil identities). A group opens when its typical subgroup would get a legible disc on
  screen, and its edges split at the same moment: each subgroup sends a branch to a port on the group's border where the
  branches join the trunk to the other group, so branch widths add up to the trunk. Down to single identities and
  single links. Strong bundles of a group are bright, weak ones faint; the branches of weak bundles show on hover. Groups are laid out once per scenario from the initial
  identifiers and links, top-down, by a deterministic force layout (Fruchterman-Reingold inside the parent disc, no
  random numbers, fixed iteration count); identities that appear later are attached to the deepest matching group.
  Marked «ілюстративно».
  Links: every live node keeps up to 2 contacts per k-bucket spread over the bucket (`src/ui/topology/overlay.ts`,
  derived from the identifiers, deterministic, illustrative: the model itself keeps only the victim table). Selecting
  a node shows its contacts and the greedy XOR lookup path towards the victim; hovering a group or an edge shows its
  composition and link counts.
  A group disc reads «65 вузлів / Сивілли: 66 %» (nodes in the network, share of Sybils); the renderer picks the
  longest wording that fits the disc and falls back to bare numbers on small discs. The prefix is not drawn on the map:
  it is in the hover card and the breadcrumb. No hint lines or provenance badges over the map; the provenance of the
  map is stated at the end of the legend.
  The legend («Умовні позначення», `src/ui/topology/Legend.tsx`) opens from a button over the map, starts with an
  annotated example group and lists every symbol of the map with the renderer's own colours and shapes.
* **Header and controls**: «Запустити» / «Пауза», «Крок Δ» (one response window), «Перезапустити» (same seed, from
  t = 0, then plays; it becomes the primary button when the run has ended); a speed dropdown ×1…×5000 in model seconds per real second (default ×500, so a 12 h run takes
  about 1.5 min; ×5000 about 9 s) and the model clock «h:mm:ss / horizon». Every action button carries a Tabler icon.
* **Palette**: hues are reserved for data (honest grey, Sybil red, victim blue, resident / event checks, verdicts,
  hijack purple, route yellow; `src/ui/theme.ts`). Actions use a neutral primary `ink` (light filled button with
  dark label, `src/ui/main.tsx` redirects its dark-scheme variables), so buttons never compete with the data. In
  charts, official-run values are ink, closed forms grey dashed, the feasible region and optimum ok-green; run badges
  are a recessive grey outline.
* **Wording**: UI strings are Ukrainian and follow the glossary and the theory base (ідентичність, перевірка,
  вікно відповіді Δ, вилучення, ресурс входу, канали обслуговування M; the four properties of Result 1 by their names in
  the theory base). Counts agree in number via `src/ui/words.ts`.
* **Protocol at work**: checks in flight (resident / event) with the verifier's local countdown of Δ, verdicts with
  response time, the j* miss counter, evictions, the t_regen countdown of evicted Sybils, the victim's routing table
  and lookups (hijacked / honest / waiting for an event check).
* **Shared check** (method «RTCT зі спільною перевіркою», `src/shared/network-shared.ts`): the same overlay and
  identifiers as `src/network.ts` for the same seed, checked by beacon pulses that reach every identity at once. The
  map shows the simultaneous check (the check halo appears on every group at once, a banner over the map gives the
  pulse number and the time left in Δ, and the pulse window can be slowed down), dashes the victim's table entries
  that hold no token of the latest resolved pulse, and links the selected node to the committee that judged its token.
  The time line marks the pulses and plots the Sybil share of the influence quota next to their share of identities.
  Result 1 shows the steps of the shared check, Sybil tokens per pulse against ηM, presence against influence with
  the bound of claim 3, committee capture against P(Bin(c, p) > c/2), and the official honest-majority run. Result 2
  shows the adversary's pool against a pulse (A/η channels) and the official shared-vs-independent run. Six attack
  scenarios: Sybil farm under independent and under shared checks, grey-zone rotation, eclipse, committee of 7 and of
  31 verifiers. `window.rtctStand.controller` is a handle for automated screenshots and the browser console.
* **Panels**: Result 1 (check life cycle, schedule without after-effect, deadline, local timing, recurring cost),
  Result 2 (adversary pool load vs k·a_h, k_sust, official capacity-scaling and cost-decomposition runs),
  Result 3 (θ = (m, λ, Δ) explorer with constraints, official feasible-region run, apply θ to the model),
  node inspector, and a reproduction check against the official derivative-attacks run.
* **Determinism**: the model advances on a fixed 1 s grid regardless of frame rate or speed; seeking rebuilds from
  the seed. `src/ui/sim/instrument.ts` observes four model methods on one instance and forwards every call unchanged,
  so an observed run equals an unobserved one on the same grid. The UI does not modify `src/network.ts`,
  `src/pool.ts` or `src/params.ts`.
* **Provenance**: only charts and tables from official runs carry a badge «прогін <runId>» (the run's prediction in
  its tooltip); official runs are the ones `figures/index.json` cites. Everything else in the UI is the in-browser model
  or a closed form; the formula behind a curve is given as a footnote of its card. The scenario panel and the
  legend state that browser numbers are not cited in the dissertation.
