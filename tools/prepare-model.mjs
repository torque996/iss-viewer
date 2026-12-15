// Converts NASA's IGOAL ISS model (NASA-3D-Resources, "International Space Station (ISS) (D) (IGOAL)")
// into a web-sized glb: metres in the viewer's station frame (x = forward, y = zenith, z = starboard),
// webp textures capped in size, simplified meshes, meshopt compression.
//   node tools/prepare-model.mjs <input.glb> <output.glb>
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, meshopt, resample } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const [, , inp, out, ratioArg, texArg] = process.argv;
const RATIO = +(ratioArg || 0.15), TEX = +(texArg || 1024);
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(), 'meshopt.encoder': MeshoptEncoder
});
const doc = await io.read(inp);
const root = doc.getRoot();
// model units are inches; IGOAL frame: +x aft->fwd flipped, +y nadir, +z port (after its root's negative scale).
// A 180° turn about x with scale 0.0254 gives metres with x forward, y zenith, z starboard.
const top = root.listScenes()[0].listChildren()[0];
top.setScale([0.0254, -0.0254, -0.0254]).setRotation([0, 0, 0, 1]).setTranslation([0, 0, 0]);
const b = getBounds(root.listScenes()[0]);
console.log('bounds m', b.min.map(v => v.toFixed(1)), b.max.map(v => v.toFixed(1)));
const node = n => root.listNodes().find(x => x.getName() === n);
for (const n of ['Cupola', 'Node3', 'PORT_ALPHA_ROT', 'STBD_ALPHA_ROT']) { const x = node(n); const w = x.getWorldTranslation(); const bb = x.getMesh() ? getBounds(x) : null; console.log(n, 'at', w.map(v => v.toFixed(2)), bb ? 'bbox ' + bb.min.map(v => v.toFixed(2)) + ' | ' + bb.max.map(v => v.toFixed(2)) : ''); }
// drop fine detail (handrails, bolts, struts, cabling: centimetre-scale parts invisible from tens of metres),
// keeping radiators; then strip attributes the viewer doesn't use
let dropped = 0;
for (const n of root.listNodes()) {
  const nm = n.getName();
  if (/Details|Handrail|Handhold/i.test(nm) && !/Radiator/i.test(nm)) { n.dispose(); dropped++; }
}
console.log('dropped detail nodes', dropped);
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) for (const s of ['COLOR_0', 'COLOR_1', 'TEXCOORD_1', 'TANGENT']) { const a = p.getAttribute(s); if (a) p.setAttribute(s, null); }
// drop the PNG fallbacks of webp textures, then shrink everything
const ext = root.listExtensionsUsed().find(e => e.extensionName === 'EXT_texture_webp');
await doc.transform(
  prune(), dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 80 }),
  weld({ tolerance: 0.0001 }),
  simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: +(process.argv[6] || 0.01), lockBorder: false }),
  prune(), dedup(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' })
);
for (const e of root.listExtensionsUsed()) if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose();
await io.write(out, doc);
let v = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) v += p.getAttribute('POSITION').getCount();
console.log('vertices', v, 'textures', root.listTextures().length);
