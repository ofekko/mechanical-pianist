# Human 2 (Euro): follow-cam luma against Human 1

`measure.cjs` (docs/evidence/human-hands-p3/, unchanged method: `?demo=etudes&t=10.25&camera=follow&quality=medium`,
960×540, final 8-bit sRGB pixels, hand ID mask eroded 1 px; headless Chromium + SwiftShader). Raw: `measure-it0.log`, `measure-it1.log`.

it0: Euro with the old Human 2 constants (colour (1.3, 1.298, 1.188), gain 1.4269): far too bright (golden 0.656), because
Euro's mean albedo (linear 0.6058 0.3082 0.1892) is about twice old Human 2's (0.2297 0.0823 0.0446).

it1 (shipped): colour = Human 1's effective albedo over Euro's mean, per channel = (0.493, 0.414, 0.558); uModelGain 1.0.

| preset | H1 luma | Euro luma | Δ | H1 R/G G/B | Euro R/G G/B (it1) | Euro R/G G/B (it0) |
|---|---|---|---|---|---|---|
| golden | 0.339 | 0.353 | +0.014 | 1.39 1.30 | 1.35 1.24 | 1.15 1.26 |
| studio | 0.339 | 0.359 | +0.020 | 1.56 1.30 | 1.49 1.21 | 1.22 1.28 |
| faded | 0.335 | 0.339 | +0.004 | 1.36 1.20 | 1.32 1.19 | 1.20 1.20 |
| moonlight | 0.235 | 0.254 | +0.019 | 1.40 0.95 | 1.36 0.92 | – |
| noir | 0.259 | 0.239 | −0.020 | 1.00 1.00 | 1.00 1.00 | – |
| noir-cyan | 0.260 | 0.252 | −0.008 | 1.00 1.00 | 1.00 1.00 | – |

All six within ±0.04 (max |Δ| 0.020); R/G moves toward Human 1's on every preset (golden 1.15 → 1.35, H1 1.39).
Note: the colour multiplier is below the lighting spec's 0.8–1.6 clamp (that clamp was written for Human 1 against the
dark old Human 2): for the Designer's review. Euro's mask includes its forearm (142974 px vs H1 93525 px).

## Re-measured after the thumb re-pose (measure-it2.log; same method, new assets)
| preset | H1 luma | Euro luma | Δ | H1 R/G G/B | Euro R/G G/B |
|---|---|---|---|---|---|
| golden | 0.339 | 0.350 | +0.011 | 1.39 1.30 | 1.36 1.25 |
| studio | 0.339 | 0.357 | +0.018 | 1.56 1.30 | 1.49 1.21 |
| faded | 0.335 | 0.338 | +0.003 | 1.36 1.20 | 1.33 1.19 |
| moonlight | 0.235 | 0.252 | +0.017 | 1.40 0.95 | 1.36 0.92 |
| noir | 0.259 | 0.237 | −0.022 | 1.00 1.00 | 1.00 1.00 |
| noir-cyan | 0.260 | 0.249 | −0.011 | 1.00 1.00 | 1.00 1.00 |
Max |Δ| 0.022, all within ±0.04. Mask 142981 px (Euro incl. forearm) vs 93525 (H1).
