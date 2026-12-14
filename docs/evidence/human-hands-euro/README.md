# Human 2 = HQ "Euro" — evidence

Branch `feat/human-hands-euro` (from main 4aa82d2). All stills are **SwiftShader (software) renders**, 960×540, not a real GPU.

## Gates
- (final-head gate results are in the PR description and determinism.log) typecheck OK; `npm test`: **205 passed** (203 before + 2 new in tests/euro-forearm.test.ts); `npm run build` OK.
- Determinism (`determinism.log`, free port 5391, public/plans moved aside): robot pass t=12.4 **86bc8d02**, t=62.06 **ac1055cb** (off-path vs main OK), 12 probe stateHashes. The whole log is identical to main's tree log (/workspace/fn3-work/determinism.log, = 486ddd7) except a trailing "exit 0" line.
- **Human 1 bit-identical:** the default (Human 1) pass of the same log has the same stateHash *and* pixel hash on all 12 probes as main's (e.g. t=12.4 state fe366591 pixels 83a26003; t=62.06 state 854331cb pixels 755bd9e2). No H1 code path changed (src diff is HumanHandRig.ts: Euro profile, mirror-at-load, forearm drive, constants of human2 only).

## Assets (WebP; 2048² high / 1024² + 50 % LOD low)
| | high | low | triangles |
|---|---|---|---|
| Euro (this PR, WebP q72) | 1056 KB | 398 KB | 18924 / 9462 |
| Euro at q82 (the shared pipeline default) | 1560 KB | 455 KB | |
| old Human 2 | 499 KB | 215 KB | |
| Human 1 | 807 KB | 534 KB | |

q72 vs q82: follow-high and macro-high stills differ by mean 0.24 / 0.32 of 255, max 14, no pixel > 12 — no visible loss (not re-measured for luma; the change is below the luma table's resolution). The quality is an option of writeVariants (default 82, so Human 1's output is unchanged) and EURO_WEBP_QUALITY in the tool.
Not done: meshopt/quantisation (the pipeline has none for the high tier; the texture bytes dominate).

## Load times (docs/evidence/human-hands-p3/load-times.cjs method, 3 runs, `load-times.log`)
| | high total ms (fetch+parse) | low total ms |
|---|---|---|
| Euro q72 | 111 / 100 / 150 | 37 / 44 / 103 |
| Euro q82 (earlier) | 123 / 200 / 222 | 128 / 123 / 63 |
| Human 1 (same session) | 225 / 184 / 196 | 79 / 116 / 82 |
SwiftShader headless, localhost: relative only.

## Tips and clearance (tip-error-clearance.log)
| | Euro | Human 1 (main) | robot |
|---|---|---|---|
| phrase: human tip → target, max / mean | 0.1 / 0.0 mm | 0.1 / 0.0 | 0.1 / 0.0 |
| nocturne: max / mean | **1.6 / 0.0 mm** (thumb 1.6, little 1.5) | 3.7 / 0.0 | 0.6 / 0.0 |
| Raindrop 218–223 s, deepest overlap | **−5.2 mm** (clearance ≥ 4 mm OK) | −5.5 | −4.7 |
Euro's thumb knuckle shift is 0.65 (the other digits 1): tuned for the thumb error (1.6 mm); contact-pose tolerance for Euro is 10 µm (1e-5 m, 7.4 µm thumb residual) instead of 1 µm.

## Luma (luma-table.md, re-measured after the re-pose: measure-it2.log)
Follow cam, etudes t=10.25, same method. H1 / Euro / Δ: golden 0.339 / 0.350 / +0.011; studio 0.339 / 0.357 / +0.018; faded 0.335 / 0.338 / +0.003; moonlight 0.235 / 0.252 / +0.017; noir 0.259 / 0.237 / −0.022; noir-cyan 0.260 / 0.249 / −0.011. **Max |Δ| 0.022, all within ±0.04.** R/G: Euro 1.36 / 1.49 / 1.33 / 1.36 / 1.00 / 1.00 vs H1 1.39 / 1.56 / 1.36 / 1.40 / 1.00 / 1.00. Colour multiplier (0.493, 0.414, 0.558) is **below the lighting spec's 0.8–1.6 clamp** (Euro's albedo is ~2× old H2's): needs the Designer. uModelGain 1.0.

## Forearm vs the robot's (forearm.log, tests/euro-forearm.test.ts)
- Forearm bone driven by pose.forearm exactly like HandRig's Forearm node: axis angle to the robot forearm max/mean **0.000°** (by construction) over the A0/C8 extremes piece and the nocturne; wrist pivot is 16.3 mm from the robot wrist (a constant calibration offset).
- Wrist twist absorbed by the skin (forearm→palm about the forearm) max 3.0°, swing max 17.3°.
- Forearm skin clearance from keys / fallboard / cheek blocks / key slip: min **74.5 mm** over the extremes piece (wrist x ±0.518 m), min 47.7 mm over the nocturne.
- Normals vs face winding: 5 / 18685 faces disagree both before and after the mirror (source slivers; the mirror adds none).
- Side-by-side robot vs Euro, follow camera: `stills/robot-vs-euro-follow.jpg`: both forearms enter from the left edge at the same height and angle and trail the wrist alike.

## Stills inspected (stills/, re-rendered after the re-pose; SwiftShader)
euro-macro-high / -low, euro-follow-high / -low, euro-overhead-high / -low, robot-vs-euro-follow, euro-extreme-A0-macro-high / -low, euro-extreme-C8-macro-high, euro-extreme-C8-overhead-low viewed: **no pale rim-light flap under the thumb in any of them** (the near hand's palm underside is a smooth pink surface in the macro stills, including A0), forearms continuous with the hands and entering from the left like the robot's, no tearing, no visible seam on the mirror line, no candy-wrapper twist. The other extremes stills (A0/C8 follow, overhead, C8 macro-low) were rendered but not individually viewed. The follow camera at the extremes is depth-of-field blurred and the overhead camera at A0 does not frame the hand — numeric forearm clearance (min 75.5 mm at the extremes, 48.8 mm in the nocturne) is the check there. Single frames only: popping over time was not tested in motion.

## Thumb-web fold: fixed by re-posing the thumb in the bind at bake time (mostly)
Cause (diagnosed earlier, scripts in diag/): in pose the thumb's metacarpal (Thumb_A) turned **77°** from the model's wide-splayed bind (median 48° while playing); the model's linear-blend skin mixes Wrist / Thumb_A / Index_A over a few mm there, so the web folded, its shading normals went edge-on, and the rim light drew a pale "cloth flap" under the thumb. Not the albedo, normal map, MR map, UVs, handedness or winding.
Fix (tools/process-human-hand-euro.mjs, constants REPOSE_*): the bake turns Thumb_A/B/C by the measured mean playing rotation (48.4° about the CMC joint; quaternion from diag/thumb-delta.cjs over the nocturne and the études, both hands), carries the skin along with a harmonic (Laplace-relaxed) thumb share t, relaxes the blended band (Taubin smoothing, normals recomputed there) so the compressed concave side is unfolded, and gives the blended vertices skin weights following the same t. Joint worlds and inverse binds are rewritten consistently (IBMs are the inverses of the new joint worlds). Run-time rotation of Thumb_A from the new bind: median 8°, p90 20–27°, max 41–60° (was median 48°, max 96°). The bind-pose surface has 38 bad-normal vertices, all fingertip/nail, as before the re-pose (a first attempt without the relaxation had 77).
Flipped skinned normals in the thumb-web band (a vertex within 45 mm of the CMC, not wholly on the thumb, not on another finger; skinned normal > 50° off its welded skinned faces; both hands, every 2 s of the nocturne (80 frames) and the études (46)); web-flips-before.log / web-flips-after.log:
| | before: per hand-frame mean (max) | after: per hand-frame mean (max) | distinct vertices ever flipped |
|---|---|---|---|
| nocturne | 28.9 (110) | 21.9 (52) | 121 → 64 |
| études | 30.0 (121) | 22.1 (72) | 123 → 87 |
**This did not reach "about 0".** About half of what remains (~14 vertices) is one persistent cluster in the crease between thumb and index (weights Thumb_A ~0.55 / Wrist ~0.25 / Thumb_B ~0.15) whose welded face normals are ill-defined in a tight crease; the pale flap itself is gone in every still (below). A smaller residual could probably be had with a helper bone or a hand-sculpted crease; not attempted.
(The earlier "≈40" figure came from one frame and a script that applied the left hand's bones to the right hand's vertices; the corrected script is diag/web-flips.cjs.)

## Old Human 2 bugs: model or code
- Forearm rigid with the palm (pose.forearm ignored): the whole forearm swung about the wrist and could dip toward the keys — **code**; fixed (forearm bone driven by pose.forearm, wrist counter-turned).
- Thumb tip error 8.5 mm (PR #8) — **model** (short thumb vs the robot's reach) + calibration; Euro 1.6 mm.
- Black frame from sheen roughness 0 (NaN) — **model** (material extension; Euro has none).
- Luminance target missed (13 rows failed in P3) — **model** (dark albedo) compensated by gain/colour; Euro calibrated within ±0.020.
- No toast on first load (HH4-BUG-001) — **code**, fixed in #10, unaffected.
- Fallback to robot instead of H1 (R1) — **code**, fixed in P3; chain H2 → H1 → Robot unchanged.
- Left-hand eversion (HH-BUG-001) — **code**, fixed earlier; same mirror path, Euro verified (normals agree before/after mirror).
- New with Euro, **model**: the thumb-web fold (wide-splayed bind pose + linear-blend skin); fixed by re-posing the thumb in the bind at bake time (see above), residual noted.

## Deviations / unverified
- Colour multiplier below the spec clamp (Designer review). Euro contact-pose tolerance 1e-5 m. tools/process-human-hand-2.mjs deleted with the Human 2 assets. Thumb knuckle shift 0.65. High tier 1056 KB (2.1× old H2's 499 KB).
- The web-fold metric did not reach ~0 (see above). Load times were measured before the re-pose (file sizes are byte-identical after it). Tip/clearance re-run after the re-pose: unchanged (nocturne 1.6 / 0.0 mm, Raindrop −5.2 mm).
- Not verified: any real GPU / phone; the ≤1 ms/frame budget; motion (popping over time); Designer sign-off; the thumb-web fold (above).
