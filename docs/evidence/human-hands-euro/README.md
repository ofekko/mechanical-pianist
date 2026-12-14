# Human 2 = HQ "Euro" — evidence

Branch `feat/human-hands-euro` (from main 4aa82d2). All stills are **SwiftShader (software) renders**, 960×540, not a real GPU.

## Gates
- typecheck OK; `npm test`: **205 passed** (203 before + 2 new in tests/euro-forearm.test.ts); `npm run build` OK.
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

## Luma (luma-table.md, unchanged method)
Max |Δ| vs Human 1 on the six presets 0.020 (golden +0.014, studio +0.020, faded +0.004, moonlight +0.019, noir −0.020, noir-cyan −0.008); R/G ratios 1.35/1.49/1.32/1.36/1.00/1.00 vs H1 1.39/1.56/1.36/1.40/1.00/1.00. Colour multiplier (0.493, 0.414, 0.558) is **below the lighting spec's 0.8–1.6 clamp** (Euro's albedo is ~2× old H2's) — needs the Designer. uModelGain 1.0.

## Forearm vs the robot's (forearm.log, tests/euro-forearm.test.ts)
- Forearm bone driven by pose.forearm exactly like HandRig's Forearm node: axis angle to the robot forearm max/mean **0.000°** (by construction) over the A0/C8 extremes piece and the nocturne; wrist pivot is 16.3 mm from the robot wrist (a constant calibration offset).
- Wrist twist absorbed by the skin (forearm→palm about the forearm) max 3.0°, swing max 17.3°.
- Forearm skin clearance from keys / fallboard / cheek blocks / key slip: min **74.5 mm** over the extremes piece (wrist x ±0.518 m), min 47.7 mm over the nocturne.
- Normals vs face winding: 5 / 18685 faces disagree both before and after the mirror (source slivers; the mirror adds none).
- Side-by-side robot vs Euro, follow camera: `stills/robot-vs-euro-follow.jpg`: both forearms enter from the left edge at the same height and angle and trail the wrist alike.

## Stills inspected (stills/)
follow / overhead / macro, high and low: forearms continuous with the hands, entering from the left, no tearing, no seam visible on the mirror line, no popping in any still (single frames only: popping over time was not tested in motion). Wrist-extreme stills at A0 and C8 (`euro-extreme-*`, synthetic one-note MIDI through the app's openFile; script tools/euro-extremes-stills.cjs): macro at A0 shows the left-end hand above the keys and the cheek block, the arm clear of the block; C8 overhead shows the right forearm entering past the right end of the keys, clear of the cheek block. The follow camera at the extremes is out of focus (depth of field) and the overhead camera at A0 does not frame the hand — numeric clearance (74.5 mm) is the real check there.

## Known defect: bright patch / "cloth flap" at the thumb web (NOT fixed)
Visible in euro-follow-*, and most clearly in euro-macro-* and euro-extreme-A0-macro-* (a pale folded flap at the base of the near hand's thumb).
Diagnosis (scripts in diag/): not the albedo (a flat colour shows it too; only 12 nail triangles map to the atlas gutter), not the normal map or the MR map (switching them off changes nothing), not the key light or specular alone. A debug shader shows the rim term (pow(1−n·v,3)) ≈ 1 over the patch: the shading normal is edge-on while the surface faces the camera. In pose the thumb's metacarpal (Thumb_A) turns **77°** from the model's wide-splayed bind pose; the model's linear-blend skin mixes Wrist / Thumb_A / Index_A over a narrow band there, so the web folds: ~40 vertices have skinned normals that disagree with their folded faces by 100–170° (in the bind pose only 38 fingertip/nail vertices disagree). It is a model-and-skinning limit (LBS collapse on a large joint angle), not a UV/normal-map/handedness/tangent/winding bug (the 5 winding-vs-normal faces were not located; the bind-pose vertices with bad normals are all fingertip/nail).
Tried: relaxing the skin weights over a 45 mm band around the thumb's CMC joint (696 vertices, 12 passes): did not help (flipped vertices 206 → 221); reverted. Proposed fixes (not done, outside a cheap change): a helper bone halfway along the thumb's turn with re-weighted web vertices, a pre-adducted thumb in the bind pose (Blender re-pose), or dual-quaternion skinning for this hand.

## Old Human 2 bugs: model or code
- Forearm rigid with the palm (pose.forearm ignored): the whole forearm swung about the wrist and could dip toward the keys — **code**; fixed (forearm bone driven by pose.forearm, wrist counter-turned).
- Thumb tip error 8.5 mm (PR #8) — **model** (short thumb vs the robot's reach) + calibration; Euro 1.6 mm.
- Black frame from sheen roughness 0 (NaN) — **model** (material extension; Euro has none).
- Luminance target missed (13 rows failed in P3) — **model** (dark albedo) compensated by gain/colour; Euro calibrated within ±0.020.
- No toast on first load (HH4-BUG-001) — **code**, fixed in #10, unaffected.
- Fallback to robot instead of H1 (R1) — **code**, fixed in P3; chain H2 → H1 → Robot unchanged.
- Left-hand eversion (HH-BUG-001) — **code**, fixed earlier; same mirror path, Euro verified (normals agree before/after mirror).
- New with Euro, **model**: the thumb-web fold above.

## Deviations / unverified
- Colour multiplier below the spec clamp (Designer review). Euro contact-pose tolerance 1e-5 m. tools/process-human-hand-2.mjs deleted with the Human 2 assets. Thumb knuckle shift 0.65. High tier 1056 KB (2.1× old H2's 499 KB).
- Not verified: any real GPU / phone; the ≤1 ms/frame budget; motion (popping over time); luma after the q72 change; Designer sign-off; the thumb-web fold (above).
