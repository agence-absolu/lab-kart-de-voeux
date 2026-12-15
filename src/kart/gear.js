import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { toonify } from '../core/toon.js'
import { asset } from '../core/asset.js'

/**
 * Les objets que le kart ramasse dans les caisses et porte ensuite sur lui.
 *
 * Le catalogue est une simple liste : ajouter une entrée — un fichier et la
 * fonction qui l'ajuste au kart — suffit à enrichir la pioche, sans toucher
 * ni au kart ni aux caisses. Chaque modèle arrive avec ses propres unités,
 * son propre cap et ses propres pièces en trop ; c'est la fonction d'ajustage
 * qui en fait un équipement, et elle seule connaît les particularités du
 * fichier qu'elle traite.
 *
 * Le rendu est celui du reste de la scène : les matériaux importés passent au
 * cel-shading, la passe de contour fait le trait.
 */
const CATALOGUE = [
  { id: 'skis', file: asset('models/gear/skis.glb'), mount: 'floor', fit: fitSkis },
  { id: 'chips', file: asset('models/gear/chips.glb'), mount: 'flag', fit: fitChips },
]

export const GEAR_COUNT = CATALOGUE.length

/**
 * Charge et ajuste le n-ième équipement du catalogue.
 *
 * @param {number} index
 * @param {THREE.DataTexture} gradientMap rampe de cel-shading de la scène
 * @returns {Promise<{object: THREE.Object3D, mount: string}|null>} prêt à
 *   être monté sur le kart, ou `null` si le catalogue est épuisé ou le
 *   fichier introuvable — la balade ne doit pas s'arrêter pour un équipement
 *   manquant.
 */
export async function loadGear(index, gradientMap) {
  const entry = CATALOGUE[index]
  if (!entry) return null

  try {
    const gltf = await new GLTFLoader().loadAsync(entry.file)
    const object = entry.fit(gltf.scene)
    toonify(object, gradientMap)
    object.name = entry.id
    return { object, mount: entry.mount }
  } catch (error) {
    console.warn(`Équipement « ${entry.id} » introuvable`, error)
    return null
  }
}

/* --------------------------------------------------------------- ajustages */

/**
 * Longueur d'un ski une fois monté, en mètres. Plus long que le kart, qui en
 * fait 3,4 : sous le châssis, des skis à sa mesure disparaîtraient sous le
 * carénage et le ramassage ne se verrait pas.
 */
const SKI_LENGTH = 4.4
/**
 * Écartement entre les deux skis, d'axe à axe : la voie du kart, mesurée sur
 * ses roues avant. Plus serré, les skis se perdent sous le carénage.
 */
const SKI_GAUGE = 1.52
/** Garde au sol : les skis frôlent le bitume sans s'y enfoncer. */
const SKI_LIFT = 0.04

/**
 * Une paire de skis sous le kart, à partir d'un modèle qui n'en contient
 * qu'un — accompagné d'un bâton et de sa dragonne, dont on n'a que faire.
 *
 * Le ski est reconnu à son emprise : c'est de loin la pièce la plus étalée au
 * sol, là où le bâton est fin et haut. Il est posé de biais dans le fichier :
 * on redresse son grand axe sur celui de la marche avant de le mettre à
 * l'échelle, sinon la boîte englobante mesurerait la diagonale et le ski
 * sortirait deux fois trop court.
 */
function fitSkis(root) {
  const ski = widestFootprint(root)

  // Un pivot par étape : le redressement, puis la mise à l'échelle. Les
  // empiler évite d'avoir à composer les transformations à la main.
  const straight = new THREE.Group()
  straight.add(ski)
  straight.rotation.y = principalYaw(ski) - Math.PI / 2

  const box = new THREE.Box3().setFromObject(straight)
  const size = box.getSize(new THREE.Vector3())
  const centre = box.getCenter(new THREE.Vector3())

  const single = new THREE.Group()
  single.add(straight)
  straight.position.set(-centre.x, -box.min.y, -centre.z)
  single.scale.setScalar(SKI_LENGTH / size.z)

  const pair = new THREE.Group()
  for (const side of [-1, 1]) {
    const copy = single.clone(true)
    copy.position.set((side * SKI_GAUGE) / 2, SKI_LIFT, 0)
    pair.add(copy)
  }
  return pair
}

/**
 * Un paquet de chips, pris dans un modèle qui en contient cinq — cinq fois la
 * même forme, superposée, chacune piochant sa case dans l'atlas d'emballages.
 * On garde le premier, le reste ne ferait que se battre pour la profondeur.
 *
 * Il est couché en paysage, normalisé à une unité et centré sur son milieu :
 * c'est le point de montage qui lui donnera sa taille, puisqu'il doit tenir
 * la place d'une pièce du kart dont on ne connaît pas l'échelle ici.
 */
function fitChips(root) {
  const bag = new THREE.Group()
  bag.add(bake(firstMesh(root)))
  // Le paquet est livré debout ; on le couche. Au bout d'un mât, il tient la
  // place d'un drapeau, et un drapeau est en paysage.
  bag.rotation.z = -Math.PI / 2

  const box = new THREE.Box3().setFromObject(bag)
  const size = box.getSize(new THREE.Vector3())
  const centre = box.getCenter(new THREE.Vector3())

  const unit = new THREE.Group()
  unit.add(bag)
  bag.position.copy(centre).negate()
  unit.scale.setScalar(1 / Math.max(size.x, size.y, size.z))
  return unit
}

/* ------------------------------------------------------------- géométrie */

/** Le premier maillage du fichier, dans l'ordre où la scène le présente. */
function firstMesh(root) {
  let found = null
  root.traverse((node) => { if (!found && node.isMesh) found = node })
  return found
}

/**
 * Recopie un maillage dans son propre repère, transformations des parents
 * cuites dans la géométrie. Le sortir de sa hiérarchie sans cela lui ferait
 * perdre la conversion d'axes que l'export a laissée au-dessus de lui.
 */
function bake(mesh) {
  mesh.updateWorldMatrix(true, false)
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
  return new THREE.Mesh(geometry, mesh.material)
}

/** La pièce dont l'ombre au sol est la plus large : ici, le ski. */
function widestFootprint(root) {
  const box = new THREE.Box3()
  const size = new THREE.Vector3()

  let best = null
  let spread = -1
  for (const child of [...root.children]) {
    box.setFromObject(child).getSize(size)
    const footprint = Math.max(size.x, size.z)
    if (footprint <= spread) continue
    spread = footprint
    best = child
  }
  return best
}

/**
 * Cap du grand axe d'un objet, vu de dessus.
 *
 * C'est la direction propre dominante de la covariance des sommets projetés
 * dans le plan du sol. En deux dimensions elle a une forme fermée : inutile
 * d'itérer comme on le fait sur les roues du kart.
 *
 * @returns {number} l'angle du grand axe, mesuré depuis +X vers +Z
 */
function principalYaw(object) {
  const centre = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3())
  const v = new THREE.Vector3()
  let xx = 0
  let xz = 0
  let zz = 0

  object.traverse((node) => {
    if (!node.isMesh) return
    const positions = node.geometry.attributes.position
    for (let i = 0; i < positions.count; i++) {
      v.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld).sub(centre)
      xx += v.x * v.x
      xz += v.x * v.z
      zz += v.z * v.z
    }
  })

  return 0.5 * Math.atan2(2 * xz, xx - zz)
}
