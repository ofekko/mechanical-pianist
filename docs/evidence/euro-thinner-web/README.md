# Euro hand: 5% less thin, thumb-web pinch fixed, whole-hand sweep (after PR #12)

All stills are SwiftShader renders (headless Chromium), motion blur and depth of field off. They show shape, not real-GPU shading.

## 1. Girth 0.90 -> 0.95 (5% less thin; the Chief's correction of the first brief, which said 0.855)
The method is the same as PR #12: the skin's offset from each bone's axis is scaled by `EURO_GIRTH`, weighted by skin weight, on the model's own bind and before the thumb re-pose. The max skin move is now 2.7 mm (it was 5.4 mm at 0.90).
- The apex pad widths grow by x1.056 (0.95/0.90), e.g. index 8.5 x 9.2 -> 9.0 x 9.7 mm.
- The farthest tip vertices don't move: 29.33 / 24.84 / 27.22 / 25.15 / 22.14 mm, thumb..little (`diag/tip-local.mjs` from PR #12).
- `HUMAN_2.tipLocal` = farthest - half pad x 0.95: thumb 22.5->22.2, index 18.5->18.2, middle 20.9->20.6, ring 18.8->18.5, little 16.7->16.4 mm. These are between the PR #11 and PR #12 values, as expected.
- Tips and clearances (`tip-error-clearance.log`, `forearm.log`):

  | Check | PR #12 | Now |
  |---|---|---|
  | Nocturne tip error max / mean | 1.4 / 0.0 mm | 1.5 / 0.0 mm |
  | Phrase tip error | 0.1 mm | 0.1 mm |
  | Raindrop deepest overlap (robot -4.7) | -5.1 mm | -5.2 mm |
  | Forearm clearance, A0/C8 | 84.2 mm | 79.1 mm |
  | Forearm clearance, nocturne | 50.2 mm | 47.7 mm |
  | Faces whose winding disagrees with their normals | - | 4 / 18665 on both hands (mirror OK) |

## 2. Thumb-index web pinch
**Where it happens.** The right hand's widest thumb extension in the études is at **t = 25.5 s** (thumb metacarpal 89.8 deg from the index metacarpal).

**Root cause.** The web-apex vertices sit 30-38 mm from the CMC and are weighted about half Thumb_A, half wrist. In that pose, Thumb_A is 54 deg from the bind, because the bake had turned the bind's thumb by the full 48.4 deg toward the *median* playing pose. Extended thumbs are nearer the model's own splayed bind. Linear blend skinning collapses half-and-half vertices by about cos(27 deg), so the apex dents into a point (`diag/sweep.cjs`; `/diag` dump).

**Fix (bake only, tools/process-human-hand-euro.mjs):**
- (a) `EURO_REPOSE` = 0.75: the bake turns 3/4 of the measured mean (36.3 deg). That splits the run-time turns between the adducted thumb (PR #11's flap) and the extended one. At t = 25.5 Thumb_A is now 44 deg from the bind.
- (b) `EURO_WEB_SMOOTH` = 20: 20 passes of Laplacian smoothing of the full weight vectors. This applies to the welded web vertices within 45 mm of the CMC that mix the thumb with the wrist/forearm (plus 2 rings around them). Vertices with more than 5% finger weight (the index knuckle) stay fixed. Weights are renormalised, with at most 4 influences, identical on every copy of a welded vertex.
- The PR #11 Taubin relax and normal recompute of the blended band stay as they were.

Also tried and rejected (numbers in the PR): weight smoothing alone, 20 and 60 passes (the notch stayed); stripping Index_A from the web (`EURO_WEB_FINGER`, left off); re-pose 0.6 (more web flips).

**Metrics** (thumb-web region, flipped skinned normals per frame mean/max, all frames at 1 s steps; full table in `sweep-table.md`). Girth 0.95 on its own almost doubles the web flips (a thicker web folds more), so the fair "before" for the fix is *girth095*:

| | main (0.90) | girth 0.95 only | after |
|---|---|---|---|
| études L | 9.1 / 71 | 16.9 / 71 | 9.9 / 92 |
| études R | 9.7 / 51 | 16.8 / 48 | 11.6 / 64 |
| nocturne L | 8.6 / 33 | 16.6 / 37 | 7.2 / 36 |
| nocturne R | 7.6 / 47 | 15.7 / 50 | 9.5 / 58 |

**Stills.**
- `stills/pair-web-etudes-R-t25.5.jpg`: the right hand at its widest extension, top-down from the player's side. Before shows the pinch point at the thumb's base; after shows a soft curve.
- `stills/strip-web-etudes-R-24.5-26.5.jpg`: 5 frames through the extension, before on top, after below.
- Other web pairs: études L 25.5, nocturne R 18.5 / 35, nocturne L 31.5.

## 3. Whole-hand sweep (both hands, études + nocturne, every 1 s)
`diag/sweep.cjs` CPU-skins each hand as three does and measures each skin region:
- flipped skinned normals (more than 50 deg off the welded face normals);
- crease: the growth of an edge's dihedral angle over the bind's, with faces skipped if they are slivers at bind (min angle under 8 deg);
- spike: the growth of the umbrella Laplacian over the mean edge length.

Regions come from the skin weights. Pose extremes found:

| Pose extreme | Frames |
|---|---|
| Max curl | études L 34, R 25.5; nocturne R 79, L 79 |
| Widest thumb | études R 25.5, L 25.5; nocturne L 57.5, R 35 |

Wrist twist stays at 3 deg or less (the rig counter-turns the wrist; swing up to 17 deg). See `sweep-table.md` and the PR description for the spot list.


## 4. Sweep result, region by region (main d9f3168 -> this PR)
Numbers are from `sweep-main.json` / `sweep-after.json` (`diag/compare.cjs`, full table in `sweep-table.md`, which also has a "girth 0.95 alone" column so the girth effect and the web fix can be told apart). Frames: études 0.5-44.5 s and nocturne 0.5-91.5 s, every 1 s, left and right hands (the right is the mirrored model). "flips" = skinned normals more than 50 deg off the face normals (mean per frame / max); "creases > 40" = edge dihedral growth over the bind above 40 deg, summed over all frames.

| Region | Frames checked | Metric main -> now | Result / fix | Stills |
|---|---|---|---|---|
| Thumb-index web | études R 24.5-26.5 (widest thumb 25.5, 89.8 deg), études L 25.5, nocturne R 18.5 / 35, L 31.5 | flips mean: études R 9.7 -> 11.6 (girth alone 16.8), études L 9.1 -> 9.9, nocturne R 7.6 -> 9.5, L 8.6 -> 7.2. creases > 40: études R 2 -> 6, L 5 -> 5; nocturne R 16 -> 22, L 11 -> 19. Spike max: R 0.064 -> 0.044; **L up 0.034 -> 0.140 (études) and 0.005 -> 0.076 (nocturne)** | **Fixed (visibly)**: repose 3/4 + 20 passes of weight smoothing; the pinch notch at the apex is a soft curve. Web numbers are better than girth-only (it doubled web flips) but not all back to main: creases > 40 are still a little above main, and the left web's spike metric is higher (still well under the knuckle/finger-joint values, ~0.26); QA should look at the left hand | `stills/pair-web-*`, `stills/strip-web-etudes-R-24.5-26.5.jpg` |
| Knuckles (MCP) | max curl: études L 34, R 25.5 / 29.5; nocturne R 79, L 79 | creases > 40: études L 25 -> 17, R 38 -> 53; nocturne L 38 -> 17, R 55 -> 99. flips mean 6.3-8.1 -> 9.5-11.8 (girth) | **Trade-off, not fixed.** Thicker flesh (girth 0.95) raises creases on the right knuckles (girth alone: 54 / 98). WEB_FMAX = 0.05 keeps the web smoothing out of the index knuckle, which brought the left hand below main; the right hand stays above main. No visible artifact at 960x540 | `stills/pair-curl-etudes-R-t29.5.jpg`, `pair-curl-nocturne-R-t79.jpg`, `pair-curl-nocturne-L-t44.5.jpg` |
| Finger joints (PIP/DIP) at full curl | same | creases > 40: 91 -> 101, 60 -> 71, 251 -> 295, 110 -> 131; max crease 118 -> 129, 151 -> 143, 118 -> 129, 166 -> 157 deg (études L / R, nocturne L / R) | No visible artifact; the small rise comes from the girth. Not changed | same stills |
| Thumb joints | same | creases > 40: 205 -> 213, 260 -> 248, 280 -> 294, 601 -> 559; flips mean 5.8 -> 6.1 | No change beyond the girth | the web stills |
| Palm | all | flips 0, crease max 11-16 deg (main 12-15) | No artifact found | pair-curl / pair-wrist |
| Wrist under twist / extension | all; nocturne R 11 s for the still | flips 0; crease max 9-18 deg (was 16-18). Twist stays 3 deg or less (the rig counter-turns the wrist); swing up to 17 deg | No artifact found | `stills/pair-wrist-nocturne-R-t11.jpg` |
| Forearm and forearm blend (the stretched part) | all | flips 0; crease max 8-13 deg; blend 12 (was 19); spike max 0.157 vs 0.141 R (tiny) | No artifact found | pair-wrist |
| Elbow end of the forearm | all; nocturne R 11 s for the still | flips 0, crease 37 / 46 deg at the cap rim, **identical to main on every frame** | Not changed. The end is an open flat cap (it was in PR #12 too); it is out of view with the live camera. Flagged, not fixed | `stills/pair-elbow-nocturne-R-t11.jpg` |
| Both hands / mirror | L and R in every row | winding 4 / 18665 faces on both hands; the right hand's numbers follow the left's | No mirror-specific artifact found. The left and right webs differ because the poses do | all |

## 5. Gates, hashes, sizes
- `npm run typecheck`: pass. `npm test`: **205 / 205**. `npm run build`: pass. `npm run test:determinism` on :5612 with `public/plans` absent (the worktree had none): **BOTH PASSES DETERMINISTIC**, exit 0.
- Robot off-path pixel hashes identical to main: t = 12.4 **86bc8d02**, t = 62.06 **ac1055cb**; all 12 probe state hashes and the robot pixel hashes are identical to the PR #12 log (`diff` of the two logs is empty).
- Human 1 (default hands) state and pixel hashes identical to main: t = 12.4 **fe366591 / 83a26003**; the whole list matches the PR #12 log.
- Committed GLBs are the default bake (no tune env): rebaking with the defaults gives a byte-identical `human_hand_euro.glb`. High **1,081,616 B**, low **407,824 B** (limit about 1.1 MB).

## 6. Deviations
- The thumb re-pose fraction went from 1.0 (48.4 deg) to 0.75 (36.3 deg): the mid-range PR #11 flap fix is a bit weaker, and the web pinch is much softer. The adducted-thumb flap was not re-measured in stills.
- Knuckle and finger-joint creases on the right hand are above main (a girth effect); see section 4.
- The weight smoothing uses `EURO_WEB_SMOOTH`, `EURO_WEB_FMAX` etc. in the bake tool (documented defaults); `EURO_WEB_FINGER` stays off.

## 7. QA handoff
Check the live camera and the 3D free camera, high tier and low tier:
- **Étude, right hand, t = 25.5 s** (widest thumb), and 24.5-26.5: web should be a soft curve, no point or crease.
- Étude, left hand, t = 25.5 and 14.5 (left web: the spike metric rose).
- Nocturne, right hand, t = 79 s (full curl) and 35 s (thumb 58.8 deg); nocturne, left hand, t = 79 s (full curl), 57.5 s (thumb 71 deg) and 31.5 s.
- Knuckles of the right hand at études t = 29.5 and nocturne t = 48.5-50.5 (crease metric highest).
- Thumb adducted (the PR #11 flap), e.g. the nocturne's tight thumb-under moments: confirm the flap has not come back.
- Wrist and the forearm stretch: any frame.

## Not verified
- Real GPU and phone (all stills are SwiftShader).
- The real play-along camera: the stills use a free camera matching HQ's angle.
- The adducted-thumb flap after the repose change (metrics only, no stills).
- Designer/HQ sign-off.
