// Shared by tools/process-human-hand.mjs and tools/process-human-hand-2.mjs:
// writes both tiers of one processed human hand model, WebP textures only.
//
//   <base>.glb      2048² WebP, full mesh   (high tier)
//   <base>_low.glb  1024² WebP, ~50% mesh   (low tier)
//
// The low mesh: weld, then meshoptimizer's simplifier at a 50% target. It only
// removes vertices; the survivors keep their JOINTS_0/WEIGHTS_0 untouched, so
// the skin and the rig (which reads bones, not vertices) are unchanged.
import { simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';

const triangles = (doc) => {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return n;
};

async function lowMesh(doc) {
  await MeshoptSimplifier.ready;
  const before = triangles(doc);
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.01, lockBorder: false }));
  return [before, triangles(doc)];
}

/** prepare(): a fresh processed Document (pruned, deduped, original textures) */
export async function writeVariants(io, prepare, outDir, base, { quality = 82 } = {}) {
  const report = [];
  const one = async (file, { size, low }) => {
    const doc = await prepare();
    let tris = [triangles(doc), triangles(doc)];
    if (low) tris = await lowMesh(doc);
    await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality }));
    await io.write(outDir + file, doc);
    const kb = statSync(outDir + file).size / 1024;
    report.push({ file, kb: Math.round(kb), triangles: tris[1], of: tris[0] });
    console.log(`${file}: ${kb.toFixed(0)} KB, ${tris[1]} triangles${low ? ` (of ${tris[0]}, ${((100 * tris[1]) / tris[0]).toFixed(1)}%)` : ''}`);
  };
  await one(`${base}.glb`, { size: 2048 });
  await one(`${base}_low.glb`, { size: 1024, low: true });
  return report;
}
