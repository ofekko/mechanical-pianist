// Shared by tools/process-human-hand.mjs and tools/process-human-hand-2.mjs:
// writes every texture/geometry variant of one processed human hand model.
//
//   <base>.ktx2.glb     2048² KTX2/Basis, full mesh  (high tier)
//   <base>_low.ktx2.glb 1024² KTX2/Basis, ~50% mesh  (low tier)
//   <base>.glb          2048² WebP, full mesh   (the high tier's fallback)
//   <base>_1k.glb       1024² WebP, full mesh   (the low tier's fallback)
// The two WebP files are the pre-KTX2 assets, rebuilt byte for byte.
//
// KTX2 (KHR_texture_basisu): normal and metal/roughness maps are UASTC with
// RDO + Zstandard (ETC1S smears normals and mixes the packed channels);
// colour, AO and specular are ETC1S (BasisLZ) at quality 255. All with mipmaps.
// Needs the KTX-Software `ktx` CLI (v4.3+) on PATH or in $KTX.
//
// The low mesh: weld, then meshoptimizer's simplifier at a 50% target. It only
// removes vertices; the survivors keep their JOINTS_0/WEIGHTS_0 untouched, so
// the skin and the rig (which reads bones, not vertices) are unchanged.
import { KHRTextureBasisu } from '@gltf-transform/extensions';
import { getTextureColorSpace, listTextureSlots, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KTX = process.env.KTX || 'ktx';

const triangles = (doc) => {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return n;
};

async function toKtx2(doc, size) {
  const dir = mkdtempSync(join(tmpdir(), 'hand-ktx2-'));
  try {
    for (const [i, tex] of doc.getRoot().listTextures().entries()) {
      const slots = listTextureSlots(tex);
      const srgb = getTextureColorSpace(tex) === 'srgb';
      const img = sharp(Buffer.from(tex.getImage()));
      const alpha = slots.includes('specularTexture') || (slots.includes('baseColorTexture') && (await img.metadata()).hasAlpha);
      const png = join(dir, `${i}.png`);
      const out = join(dir, `${i}.ktx2`);
      await img.resize(size, size, { fit: 'fill' }).toColourspace('srgb')[alpha ? 'ensureAlpha' : 'removeAlpha']().png().toFile(png);
      const format = `R8G8B8${alpha ? 'A8' : ''}_${srgb ? 'SRGB' : 'UNORM'}`;
      const uastc = slots.includes('normalTexture') || slots.includes('metallicRoughnessTexture');
      const codec = uastc
        ? ['--encode', 'uastc', '--uastc-quality', '2', '--uastc-rdo', '--uastc-rdo-l', slots.includes('normalTexture') ? '0.5' : '1', '--uastc-rdo-d', '32768', '--zstd', '18']
        : ['--encode', 'basis-lz', '--qlevel', '255', '--clevel', '4'];
      // PNGs carry no transfer function: assign it, or ktx assumes sRGB and converts linear data
      execFileSync(KTX, ['create', '--format', format, '--assign-tf', srgb ? 'srgb' : 'linear', '--generate-mipmap', ...codec, png, out], { stdio: 'pipe' });
      tex.setImage(new Uint8Array(readFileSync(out))).setMimeType('image/ktx2').setURI(`${i}.ktx2`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  doc.createExtension(KHRTextureBasisu).setRequired(true);
  for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === 'EXT_texture_webp') ext.dispose();
}

async function lowMesh(doc) {
  await MeshoptSimplifier.ready;
  const before = triangles(doc);
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.01, lockBorder: false }));
  return [before, triangles(doc)];
}

/** prepare(): a fresh processed Document (pruned, deduped, original textures) */
export async function writeVariants(io, prepare, outDir, base) {
  const report = [];
  const one = async (file, { size, ktx2, low }) => {
    const doc = await prepare();
    let tris = [triangles(doc), triangles(doc)];
    if (low) tris = await lowMesh(doc);
    if (ktx2) await toKtx2(doc, size);
    else await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 82 }));
    await io.write(outDir + file, doc);
    const kb = statSync(outDir + file).size / 1024;
    report.push({ file, kb: Math.round(kb), triangles: tris[1], of: tris[0] });
    console.log(`${file}: ${kb.toFixed(0)} KB, ${tris[1]} triangles${low ? ` (of ${tris[0]}, ${((100 * tris[1]) / tris[0]).toFixed(1)}%)` : ''}`);
  };
  await one(`${base}.glb`, { size: 2048 });
  await one(`${base}_1k.glb`, { size: 1024 });
  await one(`${base}.ktx2.glb`, { size: 2048, ktx2: true });
  await one(`${base}_low.ktx2.glb`, { size: 1024, ktx2: true, low: true });
  return report;
}
