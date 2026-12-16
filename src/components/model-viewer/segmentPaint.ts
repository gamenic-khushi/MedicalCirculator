import * as THREE from 'three'

// The colour on the measured stretch of vessel (Aki 12/16: it must start exactly at ① and end exactly
// at ②, with clearly visible edges). The cuts are not painted into the vertices, where the edge could
// only be as sharp as the triangles of the model are small; the two cut planes are given to the
// model's own material, which colours each pixel by which side of the planes it is on. The edge is
// then one pixel wide whatever the zoom, and lies exactly in the plane through ①, and in the plane
// through ②. What is still per vertex is `segLat`, how much of the wall around the centre line a
// vertex is (see vesselSegmentWeights), which only matters where a branch leaves the vessel.

export interface SegmentUniforms {
  uSegActive: { value: number }
  uSegOrigin: { value: THREE.Vector3 }
  uSegNormal: { value: THREE.Vector3 }
  uSegLength: { value: number }
  uSegColor: { value: THREE.Color }
}

export function createSegmentUniforms(color: THREE.Color): SegmentUniforms {
  return {
    uSegActive: { value: 0 },
    uSegOrigin: { value: new THREE.Vector3() },
    uSegNormal: { value: new THREE.Vector3(0, 1, 0) },
    uSegLength: { value: 0 },
    uSegColor: { value: color.clone() },
  }
}

const PATCHED = 'segmentPaintPatched'

// Makes the material colour what lies between the two planes: from the plane through `uSegOrigin`
// (normal `uSegNormal`) to the plane that far along it, multiplied by the vertices' `segLat`.
export function patchSegmentMaterial(material: THREE.Material, uniforms: SegmentUniforms) {
  if (!(material instanceof THREE.MeshStandardMaterial) || material.userData[PATCHED]) return
  material.userData[PATCHED] = true
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float segLat;\nvarying float vSegLat;\nvarying vec3 vSegWorld;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSegLat = segLat;\nvSegWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uSegActive;
uniform vec3 uSegOrigin;
uniform vec3 uSegNormal;
uniform float uSegLength;
uniform vec3 uSegColor;
varying float vSegLat;
varying vec3 vSegWorld;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (uSegActive > 0.5) {
  float along = dot(vSegWorld - uSegOrigin, uSegNormal);
  float edge = max(fwidth(along) * 0.75, 1e-6);
  float inside = smoothstep(-edge, edge, along) * smoothstep(-edge, edge, uSegLength - along);
  diffuseColor.rgb *= mix(vec3(1.0), uSegColor, inside * vSegLat);
}`,
      )
  }
  material.customProgramCacheKey = () => 'segment-paint'
  material.needsUpdate = true
}

export function patchMeshMaterials(mesh: THREE.Mesh, uniforms: SegmentUniforms) {
  for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
    patchSegmentMaterial(material, uniforms)
  }
}

// The cut planes of a measurement: through ① and through ②, both at right angles to the line from ①
// to ②, which is how the measurement cuts the vessel at its two ends.
export function segmentCutPlanes(first: THREE.Vector3, last: THREE.Vector3) {
  const normal = new THREE.Vector3().subVectors(last, first)
  const length = normal.length()
  if (length === 0) return null
  return { origin: first.clone(), normal: normal.divideScalar(length), length }
}
