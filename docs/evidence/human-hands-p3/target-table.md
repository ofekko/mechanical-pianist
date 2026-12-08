# Lighting revision (Designer, final, 8 Dec): target table after calibration D

Measured with `measure.cjs` on this branch at 61df95d (no code change since), follow and overhead cams,
`?demo=etudes&t=10.25`, high tier (WebP). Raw logs: `measure-new-follow.log`, `measure-new-overhead.log`;
main 4e0c9ce overhead: `measure-main-overhead.log`. Method: see README.md.

Calibration (revision D): the starting values of A–C were run through calib.py for 3 iterations (it0 = starting values, then it1, it2, it3);
it3 is baked as constants in `src/presentation/HumanHandRig.ts`:

| preset | key (linear) | fill_p |
|---|---|---|
| golden | (0.627, 0.9858, 1.0) | 1.884 |
| studio | (0.6735, 1.0, 0.7505) | 0.797 |
| faded | (0.8866, 1.0, 0.9114) | 1.003 |
| moonlight | (0.9489, 1.0, 0.7472) | 0.777 |
| noir | (1.0, 0.6747, 0.7155) | 1.886 |
| noir-cyan | (1.0, 0.6747, 0.7155) | 1.687 |

uModelGain: H1 1.0, H2 1.4269. H2 colour multiplier (1.3, 1.298, 1.188) (g and b ×1.10 once, in iteration 1).

Follow cam (the calibrated camera), all 6 presets:
| preset | model | luma (target) | R/G | G/B | B/G | keybed luma / separation | >0.95 px | H1−H2 luma | overhead luma: main → now (±10%) |
|---|---|---|---|---|---|---|---|---|---|
| golden | H1 | 0.339 (0.28–0.40) ✅ | 1.3884 (1.15–1.45) ✅ | 1.3025 (1.10–1.40) ✅ | 0.77 | 0.168 / 0.171 | 0.00% ✅ | +0.000 (±0.04) ✅ | 0.0726 → 0.0814 (+12.1%) ❌ |
| golden | H2 | 0.338 (0.28–0.40) ✅ | 1.4504 (1.15–1.45) ❌ | 1.4501 (1.10–1.40) ❌ | 0.69 | 0.155 / 0.183 | 0.00% ✅ | +0.000 (±0.04) ✅ | 0.0674 → 0.0679 (+0.8%) ✅ |
| studio | H1 | 0.339 (0.32–0.45) ✅ | 1.5624 (1.10–1.35) ❌ | 1.2983 (1.05–1.30) ✅ | 0.77 | 0.184 / 0.155 | 0.00% ✅ | +0.023 (±0.04) ✅ | 0.2218 → 0.2178 (-1.8%) ✅ |
| studio | H2 | 0.316 (0.32–0.45) ❌ | 1.6900 (1.10–1.35) ❌ | 1.5821 (1.05–1.30) ❌ | 0.63 | 0.168 / 0.147 | 0.00% ✅ | +0.023 (±0.04) ✅ | 0.1721 → 0.1779 (+3.3%) ✅ |
| faded | H1 | 0.335 (0.28–0.40) ✅ | 1.3562 (1.10–1.40) ✅ | 1.20 | 0.83 | 0.214 / 0.121 | 0.00% ✅ | +0.015 (±0.04) ✅ | 0.1997 → 0.2087 (+4.5%) ✅ |
| faded | H2 | 0.320 (0.28–0.40) ✅ | 1.4071 (1.10–1.40) ❌ | 1.24 | 0.81 | 0.202 / 0.118 | 0.00% ✅ | +0.015 (±0.04) ✅ | 0.1841 → 0.1845 (+0.2%) ✅ |
| moonlight | H1 | 0.235 (0.18–0.28) ✅ | 1.4028 (≥1.0) ✅ | 0.95 | 1.0560 (≤1.15) ✅ | 0.157 / 0.078 | 0.00% ✅ | +0.013 (±0.04) ✅ | 0.0702 → 0.0822 (+17.1%) ❌ |
| moonlight | H2 | 0.222 (0.18–0.28) ✅ | 1.5494 (≥1.0) ✅ | 1.08 | 0.9239 (≤1.15) ✅ | 0.145 / 0.077 | 0.00% ✅ | +0.013 (±0.04) ✅ | 0.0576 → 0.0589 (+2.2%) ✅ |
| noir | H1 | 0.259 (0.22–0.35) ✅ | 1.00 | 1.00 | 1.00 | 0.186 / 0.073 (≥0.08) ❌ | 0.00% ✅ | +0.024 (±0.04) ✅ | 0.0480 → 0.0491 (+2.1%) ✅ |
| noir | H2 | 0.235 (0.22–0.35) ✅ | 1.00 | 1.00 | 1.00 | 0.169 / 0.066 (≥0.08) ❌ | 0.00% ✅ | +0.024 (±0.04) ✅ | 0.0246 → 0.0257 (+4.3%) ✅ |
| noir-cyan | H1 | 0.260 (0.22–0.35) ✅ | 1.00 | 1.00 | 1.00 | 0.190 / 0.070 (≥0.08) ❌ | 0.00% ✅ | +0.028 (±0.04) ✅ | 0.0538 → 0.0590 (+9.8%) ✅ |
| noir-cyan | H2 | 0.232 (0.22–0.35) ✅ | 1.00 | 1.00 | 1.00 | 0.173 / 0.060 (≥0.08) ❌ | 0.00% ✅ | +0.028 (±0.04) ✅ | 0.0304 → 0.0318 (+4.6%) ✅ |

Failing rows:
- golden H1: overhead vs main +12.1% (±10%)
- golden H2: R/G 1.4504 (target 1.15–1.45)
- golden H2: G/B 1.4501 (target 1.10–1.40)
- studio H1: R/G 1.5624 (target 1.10–1.35)
- studio H2: luma 0.316 (target 0.32–0.45)
- studio H2: R/G 1.6900 (target 1.10–1.35)
- studio H2: G/B 1.5821 (target 1.05–1.30)
- faded H2: R/G 1.4071 (target 1.10–1.40)
- moonlight H1: overhead vs main +17.1% (±10%)
- noir H1: separation 0.073 (target ≥0.08)
- noir H2: separation 0.066 (target ≥0.08)
- noir-cyan H1: separation 0.070 (target ≥0.08)
- noir-cyan H2: separation 0.060 (target ≥0.08)

Shipped as is after 3 iterations, as instructed; the failing rows are listed above and nothing was tuned further.
Overhead gets no fill (fill 0.00/0.00 in the log); its remaining change vs main comes from the shared material values
(colour multipliers, emissive) and, for H1, from H1's material being matched to H2's.
