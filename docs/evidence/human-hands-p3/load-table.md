# Human hand assets: WebP only, sizes and load times (fix round)

KTX2/Basis is dropped. Both tiers are WebP GLBs: high = `<name>.glb` (2048² WebP, full mesh), low = `<name>_low.glb` (1024² WebP, ~50% of the triangles).

Median of 3 cold page loads per variant, `load-times.cjs`, headless Chromium with SwiftShader on the box, local vite dev server (5191).
`fetch` = fetch + arrayBuffer; `parse` = `GLTFLoader.parseAsync` (the WebP image decode and GPU upload happen later, at first render); `total` = `setHandKind` start to finish.

| model | tier | file | size | triangles | textures | fetch ms | parse ms | total ms |
|---|---|---|---|---|---|---|---|---|
| H1 | high | `human_hand.glb` | 826,436 B (807 KB) | 7989 | 3 × 2048² WebP | 27 | 121 | 160 |
| H1 | low | `human_hand_low.glb` | 546,696 B (534 KB) | 3992 | 3 × 1024² WebP | 14 | 53 | 81 |
| H2 | high | `human_hand_2.glb` | 511,264 B (499 KB) | 5172 | 5 × 2048² WebP | 19 | 152 | 185 |
| H2 | low | `human_hand_2_low.glb` | 220,160 B (215 KB) | 2586 | 5 × 1024² WebP | 4 | 37 | 50 |

Per-run totals (ms): H1 high 185 / 160 / 150; H1 low 41 / 92 / 81; H2 high 173 / 319 / 185; H2 low 100 / 50 / 35. Raw: `load-times.log`.
No `.ktx2` files or `basis/` transcoder remain in `public/` or `dist/` (`tests/hand-assets.test.ts` checks the repository).
