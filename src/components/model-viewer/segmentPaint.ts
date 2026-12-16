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
  // The colour of the stretch as the screen shows it (sRGB, each 0 to 1): the FFR scale's colour.
  uSegColor: { value: THREE.Vector3 }
}

export function createSegmentUniforms(color: [number, number, number]): SegmentUniforms {
  return {
    uSegActive: { value: 0 },
    uSegOrigin: { value: new THREE.Vector3() },
    uSegNormal: { value: new THREE.Vector3(0, 1, 0) },
    uSegLength: { value: 0 },
    uSegColor: { value: new THREE.Vector3(...color) },
  }
}

const PATCHED = 'segmentPaintPatched'
// How bright the plain grey of the vessel looks on average once lit (0 to 1): the colour on the
// stretch is brightened or darkened around its own colour by how much brighter or darker than this
// the surface is, so the shading stays but the average is the scale's colour.
const REFERENCE_LUMA = '0.6'

// Makes the material colour what lies between the two planes: from the plane through `uSegOrigin`
// (normal `uSegNormal`) to the plane that far along it, in the colour `uSegColor`, as much as the
// vertices' `segLat` says.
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
varying vec3 vSegWorld;
float segInside() {
  float along = dot(vSegWorld - uSegOrigin, uSegNormal);
  float edge = max(fwidth(along) * 0.75, 1e-6);
  return smoothstep(-edge, edge, along) * smoothstep(-edge, edge, uSegLength - along);
}`,
      )
      // After the lighting, the tone mapping and the colour space: the colour put on the stretch is
      // the colour the screen then shows, so it is the colour of the scale. The light and shade of
      // the surface still modulate it a little, which keeps the vessel round.
      .replace(
        '#include <colorspace_fragment>',
        `#include <colorspace_fragment>
if (uSegActive > 0.5) {
  float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
  float shade = clamp(luma / ${REFERENCE_LUMA}, 0.35, 1.5);
  vec3 painted = clamp(uSegColor * (0.05 + 0.95 * shade), 0.0, 1.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, painted, segInside() * vSegLat);
}`,
      )
  }
  material.customProgramCacheKey = () => 'segment-paint-2'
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
