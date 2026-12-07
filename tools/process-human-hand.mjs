// Turns the downloaded human hand (Sketchfab "First Person Hand - VR Ready",
// glTF + bin + 4k PNGs, not committed) into the app's assets, without Blender:
//   public/assets/human_hand*.glb    KTX2 and WebP, high and low tier: see
//                                    tools/human-hand-variants.mjs
// The OpenSceneGraph/Sketchfab wrapper nodes (whose rotations cancel), the
// cameras and the animation are dropped; the skeleton (Wrist_00 and its 21
// bones, centimetres, bones along +X) and the skinned mesh go to the scene root.
// Only core glTF plus EXT_texture_webp (WebP files) or KHR_texture_basisu (KTX2
// files, read with three's KTX2Loader) remain.
// Usage: KTX=/path/to/ktx node tools/process-human-hand.mjs [model dir]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune } from '@gltf-transform/functions';
import { writeVariants } from './human-hand-variants.mjs';
import sharp from 'sharp';

const SRC = process.argv[2] || '/workspace/human-hands/model';
const OUT = new URL('../public/assets/', import.meta.url).pathname;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ sharp });

async function prepare() {
  const doc = await io.read(`${SRC}/scene.gltf`);
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const byName = (n) => root.listNodes().find((x) => x.getName() === n);
  const skeleton = byName('Skeleton_127');
  const meshNode = root.listNodes().find((x) => x.getMesh() && x.getSkin());
  if (!skeleton || !meshNode) throw new Error('unexpected model layout');
  const bones = new Set(meshNode.getSkin().listJoints());
  const isBone = (n) => bones.has(n);
  for (const n of scene.listChildren()) scene.removeChild(n);
  for (const n of root.listNodes()) for (const c of n.listChildren()) if (c === skeleton || c === meshNode) n.removeChild(c);
  // a skinned mesh's own transform is ignored (glTF) and cancels in three.js: identity
  meshNode.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]).setName('HumanHandMesh');
  // the skeleton's wrapper nodes carry no transform (checked here, not assumed)
  for (const n of [skeleton, byName('Skeleton_127_rootJoint')]) {
    const t = n.getTranslation(), r = n.getRotation(), s = n.getScale();
    if (t.some((v) => v) || r[3] !== 1 || s.some((v) => v !== 1)) throw new Error(`${n.getName()} has a transform`);
  }
  scene.addChild(skeleton).addChild(meshNode);
  // the wrappers themselves (Sketchfab_model, the .fbx node, Group_2, RootNode, MatrixTransform_129, Hand_Mesh)
  for (const n of root.listNodes()) if (n !== skeleton && n !== meshNode && !isBone(n)) n.dispose();
  for (const a of root.listAnimations()) a.dispose();
  for (const c of root.listCameras()) c.dispose();
  // three.js does not render volume / diffuse transmission without transmission: drop them
  for (const ext of root.listExtensionsUsed()) if (!['KHR_materials_specular', 'EXT_texture_webp'].includes(ext.extensionName)) ext.dispose();
  doc.getRoot().getAsset().generator = 'tools/process-human-hand.mjs';
  await doc.transform(prune(), dedup());
  return doc;
}

await writeVariants(io, prepare, OUT, 'human_hand');
