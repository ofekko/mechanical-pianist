# Euro hands: slimmer, longer forearm — evidence

Branch `feat/euro-slim-forearm` from main afbf0df (PR #11). HQ's design notes: the hands look too big and thick; the Euro forearm should be as long as the robot's.
All stills are **SwiftShader (software) renders**, 960×540 (follow / macro: etudes t = 10.25 / 11.4, medium quality, ui off), not a real GPU.
Everything is done **at bake time** (tools/process-human-hand-euro.mjs); the only src change is HUMAN_2.tipLocal (four decimals).

## 1. Slimmer hand — method and numbers
**Chosen: girth scaling at bake (option A).** Each vertex's offset from the axis of every bone it is skinned to (axis = the bone's direction to its children, or from its parent for a leaf; wrist and forearm: the arm axis through the wrist) is scaled by **0.90**, weighted by the skin weights (positions; normals take 1/0.90 across the axis, blended the same way). Bones, bone lengths and knuckle positions do not move, so the calibration to the robot's tips is untouched. It runs on the model's own bind **before** the thumb re-pose, so the re-pose carries the slim skin along and relaxes the web as before.

**Not chosen: uniform scale (option B), and not rendered.** The app already normalises the hand's size by the index-to-little tip spread at rest (calibrate(): scale 1.034 for Euro), so a uniform scale in the bake is divided out again; it would need a new profile factor, and 8–10 % shorter fingers would have to be recovered by pushing each knuckle outward (the Base bones already move 4.6–9.9 mm; an extra ~6 mm each), which changes reach/tip mapping, puts a long gap between palm and fingers, and risks the tip and Raindrop clearance gates. Girth keeps lengths, tips and joint map exactly and reads as "the same hand, slimmer". Not "cheap", so no B stills.

| measure (baked asset, canonical left hand, mm) | before (main) | after | change |
|---|---|---|---|
| middle finger, B segment width | 19.8 | 17.8 | −10.1 % |
| wrist width / thickness (z ±5 mm) | 62.5 / 48.8 | 57.2 / 44.6 | −8.5 % / −8.6 % |
| palm thickness (z −50…−40 mm) | 64.7 | 60.4 | −6.6 % |
| palm width at the knuckle row | 107.8 | 104.7 | −2.9 % (knuckle spacing is fixed by the tip-spread calibration; only the finger widths shrink) |
| forearm width / height (z 20…40 mm, unstretched) | 59.2 / 50.2 | 53.3 / 45.2 | −10.0 % / −10.0 % |
| hand volume (z < 0) | 361.8 cm³ | 303.6 cm³ | −16.1 % |
| hand + forearm pixels in the follow still (luma mask) | 142 981 | 132 097 | −7.6 % |
Finger/forearm girth −10 %, wrist −9 %, palm depth −7 %, hand volume −16 %, visible area −7.6 %: inside HQ's "~8–10 % less overall size or ~10 % less girth". (`diag/dims.mjs`, `diag/arm-girth.mjs`)
Fingertip pads got thinner by the same 10 %, so `tipLocal` (the farthest vertex less the pad's half thickness) moves out 0.6–0.75 mm: thumb 21.9→22.5, index 17.8→18.5, middle 20.2→20.9, ring 18.1→18.8, little 16.1→16.7 mm (`diag/tip-local.mjs`: farthest vertices unchanged, 24.84 / 27.22 / 25.15 / 22.14 / 29.30 mm).

## 2. Longer forearm
| | length from the wrist origin to the forearm's end |
|---|---|
| **robot** | **0.340 m**: hand_spec.json forearm.length 0.34 = build_hand.py's z1; robot_hand.glb Forearm meshes end at z = 0.3400–0.3401 (the tube starts at z0 = 0.026) |
| Euro before | 0.2261 m (mesh; its forearm bone sits at 0.254) |
| Euro after | **0.3398 m** (mesh, −0.2 mm from the girth step's tilt); forearm bone at 0.389 m |
The length density along the arm rises smoothly from 1 at z = 50 mm to 1.75 at z = 100 mm and stays constant to the end (one smoothstep ramp; k = 1.753 so the end lands on 0.34 m). There is no stretch within 5 cm of the wrist; the forearm bone and the wrist's local offset follow, the inverse binds are recomputed as before, and the arm still enters the frame the way the robot's does (pose.forearm is the same; the camera guard already assumes 0.34 m for every hand).
**Texture:** the arm's UV panel ends at v = 0.99 (no room to extend), so the UVs stretch with the geometry: texel density along the arm in the stretched zone ≈ 5.0 → 3.3 texel/mm (high tier; the across-arm density is unchanged, ≈5 texel/mm), i.e. a steady 1.75:1 anisotropy of the fine hair/pore detail, which runs along the arm anyway. The albedo there is smooth skin; `stills/after-forearm*.jpg` show no seam, band or streak, **but they are soft (DOF/grain/medium quality in SwiftShader), so they cannot prove the absence of sub-pixel smearing**. Normals' axial share is divided by the local density.
**Twist / skin blend.** Before: the forearm was 100 % on the forearm bone from z = 2 cm, so the wrist's twist and bend were taken up in about 4 cm (wrist share 0.41 → 0.11 → 0 over 2 cm: a 0.31 drop in one cm). Now the wrist bone's share fades smoothly from 0.45 (continuous with the 0.41 below the wrist) to 0 over 15 cm (smoothstep): largest drop **0.066 per cm** (`diag/twist-spread.mjs`):
| z (cm) | −1 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| main | 0.41 | 0.11 | 0.00 | 0.00 | 0.00 | 0.01 | 0.01 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| now | 0.41 | 0.44 | 0.44 | 0.41 | 0.38 | 0.34 | 0.30 | 0.26 | 0.24 | 0.18 | 0.16 | 0.09 | 0.08 | 0.02 | 0 | 0 |
Stills: wide and close forearm free-camera shots (`forearm-robot-before-after.jpg`, `forearmclose-robot-before-after.jpg`): before, the arm ends in a visible flat cut inside the shot; after, it runs on like the robot's.

## 3. Tips, clearance, flips (tests/humanhand.test.ts, tests/euro-forearm.test.ts; logs in this folder)
| | before (main) | after |
|---|---|---|
| nocturne tip → target, max / mean | 1.6 / 0.0 mm | **1.4 / 0.0 mm** (thumb 1.3, little 1.4) |
| phrase tip → target, max / mean | 0.1 / 0.0 mm | 0.1 / 0.0 mm |
| Raindrop 218–223 s, deepest overlap (robot −4.7) | −5.2 mm | **−5.1 mm** (clearance ≥ 4 mm) |
| forearm skin clearance, A0/C8 extremes (keys / fallboard / cheek blocks / key slip) | 75.5 mm | **84.2 mm** |
| forearm skin clearance, nocturne | 48.8 mm | **50.2 mm** |
| forearm axis vs the robot forearm | 0.000° | 0.000° |
| thumb-web flipped skinned normals per hand-frame (web-flips.cjs; nocturne / etudes) | 21.9 / 22.1 (max 52 / 72) | **8.2 / 9.3** (max 44 / 71) |
| flipped skinned normals, whole hand, per frame | 111.3 / 109.6 | 89.5 / 88.1 |
| faces whose winding disagrees with their normals (both sides of the mirror) | 6 / 18 685 | 4 / 18 630 |
No rim-light flap in the follow/macro stills. (A first version that slimmed *after* the thumb re-pose raised the web count to 26: the slimming had to go before the re-pose.) The forearm's clearance is measured on the skinned mesh in node (linear blend skinning), including the new, longer arm.

## 4. Luma against Human 1 (docs/evidence/human-hands-p3/measure.cjs, measure-after.log; follow cam, etudes t = 10.25)
| preset | H1 | Euro before | Euro after | Δ vs H1 |
|---|---|---|---|---|
| golden | 0.339 | 0.350 | 0.352 | +0.013 |
| studio | 0.339 | 0.357 | 0.360 | +0.021 |
| faded | 0.335 | 0.338 | 0.341 | +0.006 |
| moonlight | 0.235 | 0.252 | 0.253 | +0.018 |
| noir | 0.259 | 0.237 | 0.240 | −0.019 |
| noir-cyan | 0.260 | 0.249 | 0.251 | −0.009 |
Max |Δ| 0.021, all within ±0.04; R/G and G/B unchanged to ±0.01 (golden R/G 1.35 vs H1 1.39). No gain or colour change was needed.

## 5. Gates (final code head; determinism.log)
typecheck OK; `npm test` 205 passed; `npm run build` OK; `test:determinism` on free port 5602 with public/plans absent (the build's plans moved aside afterwards): robot t = 12.4 **86bc8d02**, t = 62.06 **ac1055cb**, 12 probe stateHashes and the Human 1 pass (state **fe366591** / pixels **83a26003** at 12.4; **854331cb** / **755bd9e2** at 62.06; every probe) — the whole log is **identical** to PR #11's / main's (`diff` empty).

## 6. Sizes (WebP q72, same pipeline; quality default in the tool is now 72 for Euro, the shared writeVariants default 82 is untouched)
| | high | low | triangles |
|---|---|---|---|
| main (PR #11) | 1 081 620 B (1056 KB) | 407 876 B (398 KB) | 18 924 / 9 462 |
| now | **1 081 624 B (1056 KB)** | **407 664 B (398 KB)** | 18 924 / 9 460 |
Under the ~1.1 MB limit; the texture bytes dominate, geometry edits change nothing measurable.

## Stills (`stills/`; all viewed)
- `follow-robot-before-after.jpg`, `macro-robot-before-after.jpg`: robot | before (main) | after, high tier. Individual: `before-/after-follow-high`, `before-/after-macro-high`; low tier: `after-follow-low`, `after-macro-low`.
- Forearm: `forearm-robot-before-after.jpg` (wide), `forearmclose-robot-before-after.jpg` (close), `after-forearmtex-high.jpg`.
- Wrist extremes after: `euro-extreme-A0-macro-high.jpg`, `euro-extreme-C8-macro-high.jpg` (hand beside the cheek block, no penetration visible; the overhead camera does not show the arm there).
Scripts: `diag/stills.cjs`, `diag/sidebyside.cjs` (+ tools/euro-extremes-stills.cjs, measure.cjs, web-flips.cjs from PR #11).

## Not verified
Real GPU/phone; motion frame to frame; the ≤1 ms/frame budget; sub-pixel texture smearing on the stretched forearm (stills are soft); Designer/HQ sign-off on the amount of slimming (palm width at the knuckle row only −2.9 %); the lengthened arm in the live (play-along) camera and other camera shots beyond follow/macro/free.
