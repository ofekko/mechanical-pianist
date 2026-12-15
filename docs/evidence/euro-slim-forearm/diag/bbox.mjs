import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const d = await io.read(f);
  const root = d.getRoot();
  console.log(f);
  for (const n of root.listNodes()) { const m = n.getMesh(); if (!m) continue;
    for (const p of m.listPrimitives()) { const a = p.getAttribute('POSITION'); console.log(' ', n.getName(), m.getName(), a.getCount(), 'min', a.getMin([]).map(x=>x.toFixed(4)).join(','), 'max', a.getMax([]).map(x=>x.toFixed(4)).join(',')); } }
  console.log(' nodes', root.listNodes().filter(n=>!n.getMesh()).map(n=>n.getName()+'@'+n.getWorldTranslation().map(x=>x.toFixed(3))).slice(0,12).join(' | '));
}
