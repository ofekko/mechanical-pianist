# Human hands phase 3: evidence

All renders: headless Chromium with SwiftShader (ANGLE), on the box, from `vite` dev servers
for this branch and for main 4e0c9ce, `public/plans` moved aside, `?settings=default`.

## Lighting spec targets (DESIGN_SPEC_p3_lighting.md)

`target-table.md`; raw numbers in `measure-*.log` (script `measure.cjs`).

- Shot: `?demo=etudes&t=10.25&camera=follow&quality=medium` (high tier, KTX2), 960×540, both
  models at the same moment; the preset is set with `app.setStyle(id)` and the frame re-rendered.
- Pixels: the final frame (after post / grade), read with `gl.readPixels`, 8-bit sRGB.
- Hand-ID mask: a second render of the same camera into a render target with every mesh
  replaced by an unlit material (both hands' meshes white, `Key<midi>` meshes grey, everything
  else black; points/lines hidden, no background, fog or tone mapping), so occlusion is exact.
  The hand mask is eroded by 1 px (anti-aliased / DOF-blended edges dropped). It includes both
  hands (the far one is 1.31 m from the camera and gets no fill) and Human 2's sleeve.
- Luma = mean over the mask of 0.2126 R + 0.7152 G + 0.0722 B (R, G, B the stored sRGB values / 255);
  R/G, G/B, B/G are ratios of the mask's mean channels; ">0.95" counts mask pixels with luma > 0.95.
- Noir separation = |hand luma − keybed luma| (keybed = the grey ID pixels).
- Overhead: the same measure with `camera=overhead`, this branch vs main 4e0c9ce (`?hands=` explicit).
- "camera-to-hand distance" = camera to each hand's wrist (palm frame origin), per hand, per frame.

## Piano and robot unchanged

`robot-vs-main-4e0c9ce.log` (`robot-diff.cjs`): `?hands=robot`, 4 cameras × 6 presets, full-frame
FNV hashes, branch vs main: 24/24 identical. `determinism.log`: the robot pass (explicit
`?hands=robot`) keeps off-path 86bc8d02 / ac1055cb; the default (Human 1) pass is deterministic;
the 12 probe stateHashes equal main's.

## Assets, load and parse

`load-table.md` (median of 3 cold page loads per variant, `load-times.cjs`): `fetchMs` = fetch +
arrayBuffer from the local vite server; `parseMs` = `GLTFLoader.parseAsync` (for KTX2 this includes
the Basis transcoder's start-up and the transcode to BC7/BC3 on SwiftShader; for WebP the image
decode and GPU upload happen later, at first render, so the WebP numbers are not like for like).

## Stills

- `h1-|h2-` `follow-high`, `follow-low`, `overhead-high`, `overhead-low` (golden; `?handtier=`)
- `h1-macro-golden.jpg`, `h2-macro-golden.jpg`
- `presets-follow.jpg`, `presets-macro.jpg`, `presets-overhead.jpg`: H1 (top) and H2 (bottom), six presets

## Tips and clearance

`tip-error-clearance.log` (from `tests/humanhand.test.ts`).
