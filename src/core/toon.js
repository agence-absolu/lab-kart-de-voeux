import * as THREE from 'three'

/**
 * Rampe d'éclairage du cel-shading : une texture 1D de N paliers.
 * MeshToonMaterial y lit sa luminosité, ce qui remplace le dégradé lisse de
 * Lambert par des aplats francs.
 */
export function makeToonGradient(steps = 4) {
  const data = new Uint8Array(steps)
  for (let i = 0; i < steps; i++) {
    // Les premiers paliers sont rapprochés : l'ombre reste dense, la lumière s'ouvre.
    const t = (i + 1) / steps
    data[i] = Math.round(255 * Math.pow(t, 0.75))
  }
  const map = new THREE.DataTexture(data, steps, 1, THREE.RedFormat)
  map.minFilter = THREE.NearestFilter
  map.magFilter = THREE.NearestFilter
  map.generateMipmaps = false
  map.needsUpdate = true
  return map
}

/**
 * Remplace les matériaux d'un objet importé par des MeshToonMaterial en
 * conservant couleur, carte de base et transparence.
 */
export function toonify(root, gradientMap) {
  root.traverse((node) => {
    if (!node.isMesh) return
    const list = Array.isArray(node.material) ? node.material : [node.material]
    const toons = list.map((src) => {
      const toon = new THREE.MeshToonMaterial({
        color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
        map: src.map || null,
        gradientMap,
        transparent: src.transparent,
        opacity: src.opacity,
        side: src.side,
      })
      src.dispose?.()
      return toon
    })
    node.material = Array.isArray(node.material) ? toons : toons[0]
    node.castShadow = true
    node.receiveShadow = true
  })
}
