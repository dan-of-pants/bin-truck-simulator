import * as THREE from 'three';

export interface MergeOptions {
  /** Whether the resulting merged mesh casts shadows (default: true if any merged child cast shadows) */
  castShadow?: boolean;
  /** Whether the resulting merged mesh receives shadows (default: true if any merged child received shadows) */
  receiveShadow?: boolean;
  /** Optional predicate to skip specific Object3Ds (e.g. animated parts, lights, textured signs) */
  skip?: (obj: THREE.Object3D) => boolean;
  /** If true, sets matrixAutoUpdate = false on the merged mesh */
  freezeMatrix?: boolean;
}

const sharedVertexColorMatCache = new Map<string, THREE.MeshStandardMaterial>();

function getVertexColorMaterial(roughness: number, metalness: number): THREE.MeshStandardMaterial {
  // Bucket roughness/metalness cleanly so nearly-identical materials share one shader instance
  const r = Math.round(roughness * 4) / 4;
  const m = Math.round(metalness * 4) / 4;
  const key = `${r.toFixed(2)}_${m.toFixed(2)}`;
  let mat = sharedVertexColorMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: r,
      metalness: m,
      flatShading: true,
    });
    sharedVertexColorMatCache.set(key, mat);
  }
  return mat;
}

interface BucketData {
  roughness: number;
  metalness: number;
  positions: number[];
  normals: number[];
  colors: number[];
  anyCastShadow: boolean;
  anyReceiveShadow: boolean;
}

function isSimpleSolidStandardMesh(mesh: THREE.Mesh): boolean {
  if (Array.isArray(mesh.material)) return false;
  const mat = mesh.material;
  if (!(mat instanceof THREE.MeshStandardMaterial)) return false;
  if (mat.map || mat.normalMap || mat.roughnessMap || mat.metalnessMap || mat.alphaMap) return false;
  if (mat.transparent || mat.opacity < 0.99) return false;
  if (mat.emissiveIntensity > 0.02 && mat.emissive.getHex() !== 0x000000) return false;
  if (mat.side !== THREE.FrontSide) return false;
  return true;
}

/**
 * Merges eligible static solid-color flat-shaded child meshes inside `rootGroup` into a small
 * number of vertex-colored BufferGeometry meshes (typically 1-2 draw calls total!), while leaving
 * any skipped, textured, transparent, emissive, or non-standard child meshes untouched.
 */
export function mergeStaticChildren(rootGroup: THREE.Object3D, options: MergeOptions = {}): void {
  rootGroup.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();

  const skippedAncestors = new Set<THREE.Object3D>();
  const toMerge: THREE.Mesh[] = [];

  const visit = (obj: THREE.Object3D): void => {
    if (obj !== rootGroup && options.skip && options.skip(obj)) {
      skippedAncestors.add(obj);
      return;
    }
    if (obj instanceof THREE.Mesh && obj !== rootGroup && isSimpleSolidStandardMesh(obj)) {
      toMerge.push(obj);
      return;
    }
    for (let i = 0; i < obj.children.length; i++) {
      visit(obj.children[i]);
    }
  };
  visit(rootGroup);

  if (toMerge.length <= 1) return;

  const buckets = new Map<string, BucketData>();
  const relMat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();
  const cTmp = new THREE.Color();

  for (let i = 0; i < toMerge.length; i++) {
    const mesh = toMerge[i];
    const srcGeo = mesh.geometry;
    const posAttr = srcGeo.getAttribute('position');
    if (!posAttr || posAttr.count === 0) continue;

    const mat = mesh.material as THREE.MeshStandardMaterial;
    const r = Math.round(mat.roughness * 4) / 4;
    const m = Math.round(mat.metalness * 4) / 4;
    const key = `${r.toFixed(2)}_${m.toFixed(2)}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        roughness: r,
        metalness: m,
        positions: [],
        normals: [],
        colors: [],
        anyCastShadow: false,
        anyReceiveShadow: false,
      };
      buckets.set(key, bucket);
    }

    if (mesh.castShadow) bucket.anyCastShadow = true;
    if (mesh.receiveShadow) bucket.anyReceiveShadow = true;

    relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
    normalMat.getNormalMatrix(relMat);

    // Work on non-indexed triangle list so flat-shaded normals & vertex colors merge cleanly
    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
    const gPos = geo.getAttribute('position');
    let gNorm = geo.getAttribute('normal');
    if (!gNorm) {
      geo.computeVertexNormals();
      gNorm = geo.getAttribute('normal');
    }
    const gColor = geo.getAttribute('color');

    const baseR = mat.color.r;
    const baseG = mat.color.g;
    const baseB = mat.color.b;

    const count = gPos.count;
    for (let v = 0; v < count; v++) {
      vPos.fromBufferAttribute(gPos, v).applyMatrix4(relMat);
      bucket.positions.push(vPos.x, vPos.y, vPos.z);

      vNorm.fromBufferAttribute(gNorm, v).applyMatrix3(normalMat).normalize();
      bucket.normals.push(vNorm.x, vNorm.y, vNorm.z);

      if (gColor) {
        cTmp.fromBufferAttribute(gColor, v);
        bucket.colors.push(cTmp.r * baseR, cTmp.g * baseG, cTmp.b * baseB);
      } else {
        bucket.colors.push(baseR, baseG, baseB);
      }
    }

    if (geo !== srcGeo) {
      geo.dispose();
    }
  }

  // Remove merged source meshes from their parents
  for (let i = 0; i < toMerge.length; i++) {
    const mesh = toMerge[i];
    if (mesh.parent) {
      mesh.parent.remove(mesh);
    }
    mesh.geometry.dispose();
  }

  // Prune empty non-skipped groups left behind
  const pruneEmpty = (obj: THREE.Object3D): void => {
    for (let i = obj.children.length - 1; i >= 0; i--) {
      const child = obj.children[i];
      if (skippedAncestors.has(child)) continue;
      pruneEmpty(child);
      if (
        child.type === 'Group' &&
        child.children.length === 0 &&
        child.name === ''
      ) {
        obj.remove(child);
      }
    }
  };
  pruneEmpty(rootGroup);

  // Add merged meshes back to rootGroup
  for (const bucket of buckets.values()) {
    if (bucket.positions.length === 0) continue;
    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
    mergedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
    mergedGeo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.colors, 3));
    mergedGeo.computeBoundingSphere();

    const mat = getVertexColorMaterial(bucket.roughness, bucket.metalness);
    const mergedMesh = new THREE.Mesh(mergedGeo, mat);
    mergedMesh.castShadow =
      options.castShadow !== undefined ? options.castShadow : bucket.anyCastShadow;
    mergedMesh.receiveShadow =
      options.receiveShadow !== undefined ? options.receiveShadow : bucket.anyReceiveShadow;
    if (options.freezeMatrix) {
      mergedMesh.updateMatrix();
      mergedMesh.matrixAutoUpdate = false;
    }
    rootGroup.add(mergedMesh);
  }
}

/**
 * Deduplicates static non-emissive, non-transparent, untextured MeshStandardMaterials across an
 * entire scene graph so WebGL minimizes shader/uniform switches.
 * Pass `skipMaterials` for materials that are dynamically mutated at runtime (e.g. headlights, beacons, hazards).
 */
export function deduplicateSceneMaterials(
  root: THREE.Object3D,
  skipMaterials?: Set<THREE.Material>
): number {
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  let replaced = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) return;
    const mat = obj.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;
    if (skipMaterials && skipMaterials.has(mat)) return;
    // Skip dynamic/special materials
    if (mat.map || mat.normalMap || mat.alphaMap || mat.vertexColors) return;
    if (mat.transparent || mat.opacity < 0.99) return;
    if (mat.emissiveIntensity > 0.01 && mat.emissive.getHex() !== 0x000000) return;

    const r = Math.round(mat.roughness * 10) / 10;
    const m = Math.round(mat.metalness * 10) / 10;
    const key = `${mat.color.getHex()}_${r}_${m}_${mat.flatShading ? 1 : 0}_${mat.side}_${mat.fog ? 1 : 0}`;
    const existing = cache.get(key);
    if (existing) {
      if (obj.material !== existing) {
        obj.material = existing;
        replaced++;
      }
    } else {
      cache.set(key, mat);
    }
  });

  return replaced;
}
