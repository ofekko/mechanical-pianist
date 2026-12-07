import { describe, expect, test } from 'vitest';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { HUMAN_1, HUMAN_2 } from '../src/presentation/HumanHandRig';
import { handTier } from '../src/presentation/HandView';
import { existsSync } from 'node:fs';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const read = (name: string) => io.read(`public/assets/${name}.glb`);
const triangles = (doc: Document) =>
  doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0);
/** the skeleton as the rig sees it: joint names, their local transforms and inverse bind matrices */
const skin = (doc: Document) => {
  const s = doc.getRoot().listSkins()[0];
  return {
    joints: s.listJoints().map((j) => [j.getName(), j.getTranslation(), j.getRotation(), j.getScale()]),
    ibm: Array.from(s.getInverseBindMatrices()!.getArray()!),
  };
};

describe('human hand asset variants', () => {
  for (const profile of [HUMAN_1, HUMAN_2]) {
    test(`${profile.id}: KTX2 high/low and their WebP fallbacks share one skeleton; low is ~50% of the triangles`, async () => {
      const webp = await read(profile.assets.high.webp);
      const ref = skin(webp);
      const full = triangles(webp);
      for (const tier of ['high', 'low'] as const) {
        for (const name of [profile.assets[tier].ktx2, profile.assets[tier].webp]) {
          const doc = await read(name);
          expect(skin(doc)).toEqual(ref);
          const ktx2 = name.endsWith('.ktx2');
          const mimes = new Set(doc.getRoot().listTextures().map((t) => t.getMimeType()));
          expect([...mimes]).toEqual([ktx2 ? 'image/ktx2' : 'image/webp']);
          expect(doc.getRoot().listExtensionsRequired().map((e) => e.extensionName)).toContain(ktx2 ? 'KHR_texture_basisu' : 'EXT_texture_webp');
          const tris = triangles(doc);
          if (tier === 'low' && ktx2) expect(Math.abs(tris / full - 0.5)).toBeLessThan(0.02);
          else expect(tris).toBe(full);
          // every remaining vertex still fully skinned
          for (const p of doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) {
            const w = p.getAttribute('WEIGHTS_0')!;
            const v = [0, 0, 0, 0];
            for (let i = 0; i < w.getCount(); i++) expect(Math.abs(w.getElement(i, v).reduce((a, b) => a + b, 0) - 1)).toBeLessThan(2e-3);
          }
        }
      }
    });
  }

  test('the Basis transcoder is served from public/basis', () => {
    expect(existsSync('public/basis/basis_transcoder.js')).toBe(true);
    expect(existsSync('public/basis/basis_transcoder.wasm')).toBe(true);
  });
});

describe('hand tier', () => {
  test('low on low quality, phones and low-end machines; ?handtier= overrides', () => {
    expect(handTier({ quality: 'high', coarse: false })).toBe('high');
    expect(handTier({ quality: 'medium', coarse: false, deviceMemory: 8, cores: 8 })).toBe('high');
    expect(handTier({ quality: 'low', coarse: false })).toBe('low');
    expect(handTier({ quality: 'high', coarse: true })).toBe('low');
    expect(handTier({ quality: 'high', coarse: false, deviceMemory: 4 })).toBe('low');
    expect(handTier({ quality: 'high', coarse: false, cores: 4 })).toBe('low');
    expect(handTier({ quality: 'low', coarse: true, param: 'high' })).toBe('high');
    expect(handTier({ quality: 'high', coarse: false, param: 'low' })).toBe('low');
    expect(handTier({ quality: 'high', coarse: false, param: 'junk' })).toBe('high');
  });
});
