// Turns the second human hand model (glTF + bin, a mirrored pair of hands
// with sleeved forearms, not committed) into the app's assets, without Blender:
//   public/assets/human_hand_2.glb     2048² WebP textures (desktop, high quality)
//   public/assets/human_hand_2_1k.glb  1024² WebP textures (phones, medium and low)
// Kept: the right hand (.R joints, with its forearm and sleeve; the left is
// baked from it at load, as for the first model), in metres, already in the
// robot's frame (fingers -Z, back of the hand +Y), bones along +Y. Dropped:
// the OpenSceneGraph/Sketchfab wrapper nodes (their transform is folded into
// the root joint), the cameras, the 52 morph targets and the 5 animations,
// the left hand's triangles and joints, and the material extensions three.js
// cannot render here: volume and diffuse transmission (not without transmission)
// and sheen (its colour is 0.02, invisible, and its roughness 0 makes three.js's
// sheen term NaN: the whole frame went black through the post-processing).
//
// Textures: the model's five 4096² maps (images/Albedo.png,
// Roughness.png_metalrough.png, Normal.png, AO.png, Specular.png_specular.png
// beside the .gltf), resized and re-encoded as WebP. The specular map's alpha
// (KHR_materials_specular, strength up to 0.15 × 0.5) is kept.
// Usage: node tools/process-human-hand-2.mjs [model dir]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';
import { existsSync, readFileSync, statSync } from 'node:fs';

const SRC = process.argv[2] || '/workspace/human-hands-2/model';
const OUT = new URL('../public/assets/', import.meta.url).pathname;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ sharp });

async function load() {
  const json = JSON.parse(readFileSync(`${SRC}/Hands.gltf`, 'utf8'));
  const resources = {};
  for (const b of json.buffers) resources[b.uri] = new Uint8Array(readFileSync(`${SRC}/${b.uri}`));
  for (const im of json.images ?? []) {
    if (!existsSync(`${SRC}/${im.uri}`)) throw new Error(`missing texture ${SRC}/${im.uri}`);
    resources[im.uri] = new Uint8Array(readFileSync(`${SRC}/${im.uri}`));
  }
  return io.readJSON({ json, resources });
}

async function build(size, file) {
  const doc = await load();
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const meshNode = root.listNodes().find((x) => x.getMesh() && x.getSkin());
  const rootJoint = root.listNodes().find((x) => x.getName() === 'Skeleton_1653_rootJoint');
  if (!meshNode || !rootJoint) throw new Error('unexpected model layout');
  const skin = meshNode.getSkin();
  const joints = skin.listJoints();
  // the right hand: the root joint and the 23 .R joints, first in the skin's list
  const keep = joints.findIndex((j) => /\.L_\d+$/.test(j.getName()));
  if (keep !== 24 || joints.slice(1, keep).some((j) => !/\.R_\d+$/.test(j.getName()))) throw new Error('unexpected joint order');
  // the wrappers' transform (Sketchfab_model · .fbx · … · rig · Skeleton_1653) folded into the root joint
  rootJoint.setMatrix(rootJoint.getWorldMatrix());
  for (const n of scene.listChildren()) scene.removeChild(n);
  for (const n of root.listNodes()) for (const c of n.listChildren()) if (c === rootJoint || c === meshNode) n.removeChild(c);
  meshNode.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]).setName('HumanHand2Mesh');
  scene.addChild(rootJoint).addChild(meshNode);

  const mesh = meshNode.getMesh();
  mesh.setWeights([]);
  for (const prim of mesh.listPrimitives()) {
    for (const t of prim.listTargets()) {
      prim.removeTarget(t);
      for (const a of t.listAttributes()) a.dispose();
      t.dispose();
    }
    // the left hand: triangles with a vertex weighted mostly to a .L joint go;
    // the few right-hand vertices with a little left weight lose it (renormalised)
    const J = prim.getAttribute('JOINTS_0');
    const W = prim.getAttribute('WEIGHTS_0');
    const idx = prim.getIndices();
    const j = [0, 0, 0, 0];
    const w = [0, 0, 0, 0];
    const left = new Uint8Array(J.getCount());
    let cleaned = 0;
    for (let v = 0; v < J.getCount(); v++) {
      J.getElement(v, j);
      W.getElement(v, w);
      let l = 0;
      let s = 0;
      for (let k = 0; k < 4; k++) {
        if (j[k] >= keep) {
          l += w[k];
          w[k] = 0;
          j[k] = 0;
        }
        s += w[k];
      }
      left[v] = l > 0.5 ? 1 : 0;
      if (!left[v] && l > 0) {
        cleaned++;
        for (let k = 0; k < 4; k++) w[k] /= s;
        J.setElement(v, j);
        W.setElement(v, w);
      }
    }
    const out = [];
    for (let t = 0; t < idx.getCount(); t += 3) {
      const a = idx.getScalar(t), b = idx.getScalar(t + 1), c = idx.getScalar(t + 2);
      if (!left[a] && !left[b] && !left[c]) out.push(a, b, c);
    }
    idx.setArray(new Uint32Array(out));
    compactPrimitive(prim);
    console.log(`right hand: ${prim.getAttribute('POSITION').getCount()} vertices, ${out.length / 3} triangles (${cleaned} right-hand vertices lost a little left-hand weight)`);
  }
  // the skin: the right hand's joints only (JOINTS_0 indices are unchanged: the left ones were last)
  const ibm = skin.getInverseBindMatrices();
  ibm.setArray(ibm.getArray().slice(0, keep * 16));
  for (const jn of joints.slice(keep)) skin.removeJoint(jn);
  skin.setSkeleton(rootJoint);
  // everything else: the wrappers, the left joints, the cameras, the animations (and morph weights)
  const kept = new Set([rootJoint, meshNode, ...joints.slice(0, keep)]);
  for (const n of root.listNodes()) if (!kept.has(n)) n.dispose();
  for (const a of root.listAnimations()) {
    for (const sm of a.listSamplers()) {
      sm.getInput()?.dispose();
      sm.getOutput()?.dispose();
      sm.dispose();
    }
    for (const ch of a.listChannels()) ch.dispose();
    a.dispose();
  }
  for (const c of root.listCameras()) c.dispose();
  for (const ext of root.listExtensionsUsed())
    if (!['KHR_materials_specular', 'KHR_materials_ior', 'EXT_texture_webp'].includes(ext.extensionName)) ext.dispose();
  // three.js's loader strips '.' (and other path characters) from node names: use '_' instead
  for (const n of root.listNodes()) n.setName(n.getName().replace(/[.\[\]:/]/g, '_'));
  root.getAsset().generator = 'tools/process-human-hand-2.mjs';
  await doc.transform(prune(), dedup(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 82 }));
  await io.write(OUT + file, doc);
  console.log(`${file}: ${(statSync(OUT + file).size / 1024).toFixed(0)} KB`);
}

await build(2048, 'human_hand_2.glb');
await build(1024, 'human_hand_2_1k.glb');
