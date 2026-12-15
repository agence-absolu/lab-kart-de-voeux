import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { toonify } from '../core/toon.js'
import { asset } from '../core/asset.js'

const KART_LENGTH = 3.4
/** Hauteur, en fraction de la hauteur du modèle, où l'on coupe le drapeau. */
const FLAG_CUT = 0.7
/** Braquage maximal des roues avant et tours de volant correspondants. */
const WHEEL_LOCK = 0.42
const STEERING_LOCK = 1.6
/** Part de l'étoffe du drapeau qu'un équipement hissé vient occuper. */
const FLAG_FILL = 0.6
/**
 * Part de l'équipement hissé qui passe en deçà du mât. L'étoffe s'écarte du
 * mât sans le toucher ; un objet posé sur sa seule emprise flotterait à côté,
 * sans attache visible. On le ramène donc jusqu'à chevaucher la hampe.
 */
const FLAG_OVERLAP = 0.18
/** Hauteur et durée du bond déclenché par un ramassage. */
const HOP_HEIGHT = 0.8
const HOP_TIME = 0.62

/**
 * Charge le modèle et le normalise : recentré, mis à l'échelle, roues posées
 * sur le sol, nez vers +Z. Le fichier vient d'un export OBJ sans convention
 * d'orientation — on la déduit de la boîte englobante.
 *
 * Les pièces mobiles (drapeau, volant, roues avant) sont découpées de la
 * géométrie et replacées dans leurs propres pivots (voir {@link splitParts}).
 */
export async function loadKart(gradientMap) {
  const gltf = await new GLTFLoader().loadAsync(asset('models/kart.glb'))
  const raw = gltf.scene

  const parts = splitParts(raw)

  const box = new THREE.Box3().setFromObject(raw)
  const size = box.getSize(new THREE.Vector3())

  // L'axe horizontal le plus long est le sens de marche.
  const alongX = size.x >= size.z
  const model = new THREE.Group()
  const inner = new THREE.Group()
  inner.add(raw)

  raw.position.sub(box.getCenter(new THREE.Vector3()))
  // +90° et non -90° : le modèle a son nez du côté opposé au drapeau, et
  // c'est le nez qui doit regarder vers +Z.
  if (alongX) inner.rotation.y = Math.PI / 2

  const scale = KART_LENGTH / Math.max(size.x, size.z)
  inner.scale.setScalar(scale)
  model.add(inner)

  // Les pneus touchent le sol : on remonte de la demi-hauteur mise à l'échelle.
  inner.position.y = (size.y / 2) * scale

  toonify(model, gradientMap)
  parts.body = bodyMaterials(model)
  model.userData.parts = parts
  return model
}

/**
 * Retrouve les matériaux de carrosserie.
 *
 * Ce sont les seuls matériaux colorés du modèle : tout le reste est neutre —
 * le noir des pneus, le gris du châssis, le blanc des jantes. On les repère
 * donc à leur saturation plutôt qu'à leur nom, que l'export n'a pas conservé.
 * `toonify` ayant donné à chaque maillage son propre matériau, il y en a
 * plusieurs pour une seule teinte.
 */
function bodyMaterials(root) {
  const found = []
  root.traverse((node) => {
    if (!node.isMesh) return
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      const { r, g, b } = material.color
      if (Math.max(r, g, b) - Math.min(r, g, b) > 0.05) found.push(material)
    }
  })
  return found
}

/* -------------------------------------------------------------- découpage */

/**
 * Sépare du maillage les pièces qui doivent bouger.
 *
 * Le modèle est un maillage unique par matériau : on découpe donc dans la
 * géométrie. Le drapeau se repère à sa hauteur, le volant et les roues avant
 * sont des îlots de triangles isolés qu'on identifie à leur position.
 */
function splitParts(raw) {
  const meshes = []
  raw.traverse((n) => { if (n.isMesh) meshes.push(n) })

  const bounds = new THREE.Box3()
  for (const m of meshes) {
    m.geometry.computeBoundingBox()
    bounds.union(m.geometry.boundingBox)
  }
  const size = bounds.getSize(new THREE.Vector3())
  // Axes du modèle : le plus long est le sens de marche, l'autre la largeur.
  const long = size.x >= size.z ? 'x' : 'z'
  const lat = long === 'x' ? 'z' : 'x'

  const flag = splitFlag(raw, meshes, bounds)
  // Le drapeau est planté à l'arrière : son abscisse donne le sens du modèle.
  const rear = Math.sign(flag.pivot.position[long] || 1)

  const steering = []
  const frontWheels = []

  for (const mesh of meshes) {
    const geo = mesh.geometry
    const pos = geo.attributes.position
    const taken = new Set()

    for (const comp of segment(pos)) {
      const box = compBox(pos, comp)
      const centre = box.getCenter(new THREE.Vector3())
      const offLat = Math.abs(centre[lat]) / (size[lat] / 2)
      const onGround = box.min.y < bounds.min.y + size.y * 0.02

      // Le volant : un îlot haut placé, dans l'axe du kart.
      if (!onGround && offLat < 0.25 && centre.y > bounds.min.y + size.y * 0.45 && comp.length > 120) {
        steering.push({ mesh, source: pos, comp, centre })
        comp.forEach((t) => taken.add(t))
        continue
      }
      // Les roues avant : posées au sol, déportées, côté nez.
      if (onGround && offLat > 0.45 && Math.sign(centre[long]) === -rear) {
        frontWheels.push({ mesh, source: pos, comp, centre })
        comp.forEach((t) => taken.add(t))
      }
    }

    if (taken.size) detach(mesh, taken)
  }

  return {
    flag,
    steering: steering.map((s) => pivotFor(s, axisOf(s))),
    wheels: frontWheels.map((w) => pivotFor(w, new THREE.Vector3(0, 1, 0))),
  }
}

/**
 * Détache le haut du mât et son drapeau.
 *
 * Tous les triangles entièrement au-dessus de la coupe partent dans un pivot
 * placé sur l'axe du mât, à la hauteur de coupe — le mât reste donc
 * visuellement soudé quand le pivot tourne.
 */
function splitFlag(raw, meshes, bounds) {
  const cut = bounds.min.y + (bounds.max.y - bounds.min.y) * FLAG_CUT

  const pivot = new THREE.Group()
  const cloth = new THREE.Group()
  pivot.add(cloth)
  raw.add(pivot)

  const parts = []

  for (const mesh of meshes) {
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    const pos = geo.attributes.position
    const keep = []
    const lift = []

    for (let i = 0; i < pos.count; i += 3) {
      const target = (pos.getY(i) > cut && pos.getY(i + 1) > cut && pos.getY(i + 2) > cut)
        ? lift
        : keep
      for (let k = 0; k < 3; k++) {
        target.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k))
      }
    }
    mesh.geometry = fromPositions(keep)
    if (!lift.length) continue

    const part = { material: mesh.material, geometry: fromPositions(lift) }
    part.geometry.computeBoundingBox()
    const bb = part.geometry.boundingBox
    // Emprise au sol : le mât est fin, l'étoffe est large. C'est ce qui les
    // distingue, et c'est le mât qui donne l'axe de rotation.
    part.spread = Math.hypot(bb.max.x - bb.min.x, bb.max.z - bb.min.z)
    parts.push(part)
  }

  if (!parts.length) return { pivot, cloth }

  const mast = parts.reduce((a, b) => (a.spread <= b.spread ? a : b))
  const bb = mast.geometry.boundingBox
  const anchor = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.min.y, (bb.min.z + bb.max.z) / 2)
  pivot.position.copy(anchor)

  for (const part of parts) {
    part.geometry.translate(-anchor.x, -anchor.y, -anchor.z)
    ;(part === mast ? pivot : cloth).add(new THREE.Mesh(part.geometry, part.material))
  }

  return { pivot, cloth }
}

/**
 * Regroupe les triangles d'une géométrie en îlots connexes, par union-find
 * sur les sommets arrondis au quart d'unité (deux sommets confondus dans le
 * fichier ne le sont pas toujours au bit près).
 *
 * @returns {number[][]} un tableau d'indices de triangles par îlot
 */
function segment(pos) {
  const tris = pos.count / 3
  const parent = new Array(tris)
  for (let i = 0; i < tris; i++) parent[i] = i
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }

  const seen = new Map()
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k
      const key = `${Math.round(pos.getX(i) * 4)},${Math.round(pos.getY(i) * 4)},${Math.round(pos.getZ(i) * 4)}`
      const other = seen.get(key)
      if (other === undefined) seen.set(key, t)
      else {
        const a = find(t)
        const b = find(other)
        if (a !== b) parent[b] = a
      }
    }
  }

  const groups = new Map()
  for (let t = 0; t < tris; t++) {
    const root = find(t)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(t)
  }
  return [...groups.values()]
}

function compBox(pos, comp) {
  const box = new THREE.Box3()
  const v = new THREE.Vector3()
  for (const t of comp) {
    for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(pos, t * 3 + k))
  }
  return box
}

/**
 * Rend à la carte graphique la géométrie et les matériaux d'un équipement
 * démonté. Les textures ne sont pas touchées : la rampe de cel-shading est
 * celle de toute la scène, et l'atlas d'un modèle resservira au rechargement
 * suivant.
 */
function dispose(object) {
  object.traverse((node) => {
    if (!node.isMesh) return
    node.geometry.dispose()
    for (const material of [node.material].flat()) material.dispose()
  })
}

/** Retire de la géométrie les triangles listés. */
function detach(mesh, taken) {
  const pos = mesh.geometry.attributes.position
  const keep = []
  for (let t = 0; t < pos.count / 3; t++) {
    if (taken.has(t)) continue
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k
      keep.push(pos.getX(i), pos.getY(i), pos.getZ(i))
    }
  }
  mesh.geometry = fromPositions(keep)
}

/** Sort un îlot dans son propre pivot, placé en son centre. */
function pivotFor({ mesh, source, comp, centre }, axis) {
  const pos = source
  const list = []
  for (const t of comp) {
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k
      list.push(pos.getX(i) - centre.x, pos.getY(i) - centre.y, pos.getZ(i) - centre.z)
    }
  }
  const pivot = new THREE.Group()
  pivot.position.copy(centre)
  pivot.add(new THREE.Mesh(fromPositions(list), mesh.material))
  pivot.userData.axis = axis
  // Enfant du maillage d'origine : il hérite ainsi de son repère, dans
  // lequel les coordonnées de la géométrie sont exprimées.
  mesh.add(pivot)
  return pivot
}

/**
 * Axe de rotation d'un îlot en forme de disque : la direction dans laquelle
 * ses sommets s'étalent le moins. On la trouve par itération de puissance sur
 * `tr(C)·I − C`, dont le vecteur propre dominant est celui de plus petite
 * valeur propre de la covariance `C`.
 */
function axisOf({ source, comp, centre }) {
  const pos = source
  const c = new Array(9).fill(0)
  const v = new THREE.Vector3()
  let n = 0
  for (const t of comp) {
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, t * 3 + k).sub(centre)
      const a = [v.x, v.y, v.z]
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i * 3 + j] += a[i] * a[j]
      n++
    }
  }
  for (let i = 0; i < 9; i++) c[i] /= n
  const trace = c[0] + c[4] + c[8]
  for (let i = 0; i < 3; i++) c[i * 3 + i] = trace - c[i * 3 + i]
  for (let i = 0; i < 9; i++) if (i % 4) c[i] = -c[i]

  let u = new THREE.Vector3(0.577, 0.577, 0.577)
  for (let it = 0; it < 64; it++) {
    u = new THREE.Vector3(
      c[0] * u.x + c[1] * u.y + c[2] * u.z,
      c[3] * u.x + c[4] * u.y + c[5] * u.z,
      c[6] * u.x + c[7] * u.y + c[8] * u.z,
    ).normalize()
  }
  return u
}

function fromPositions(list) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(list, 3))
  geo.computeVertexNormals()
  return geo
}

/* ------------------------------------------------------------------- kart */

/**
 * Le kart sur le circuit. Il ne pilote pas : il est posé sur le tracé à une
 * abscisse donnée, avec le roulis, le braquage et le drapeau qui vont avec.
 */
export class Kart {
  constructor(model) {
    this.object = new THREE.Group()
    this.object.add(model)
    const parts = model.userData.parts
    this.flag = parts.flag
    this.steering = parts.steering
    this.wheels = parts.wheels
    this.lean = 0
    this.steer = 0
    this.time = 0
    this.body = parts.body ?? []
    // Les équipements ramassés vivent dans le repère du kart, pas dans celui
    // du modèle : ils se posent donc par rapport au sol, pas par rapport au
    // châssis, qui est lui-même remonté de la hauteur des pneus.
    this.gear = new THREE.Group()
    this.object.add(this.gear)
    // Ce qui est monté, par identifiant : un équipement se pose une fois pour
    // toutes, et on sait quoi démonter quand la panoplie est complète.
    this.equipped = new Map()
    // Compte à rebours du bond. Au repos, il est échu.
    this.hopTime = HOP_TIME
    // La livrée visée. Elle part de la teinte d'origine du modèle : tant
    // qu'aucune boîte n'a été traversée, rien ne bouge.
    this.livery = this.body[0]?.color.clone() ?? new THREE.Color('#ffffff')
    this._basis = new THREE.Matrix4()
    this._quat = new THREE.Quaternion()
  }

  /**
   * @param {object} frame repère du circuit (position, tangent, right, normal)
   * @param {number} steer braquage normalisé, 1 dans le virage le plus serré
   * @param {number} dt    durée de la frame, en secondes
   * @param {number} speed vitesse normalisée, 0 à l'arrêt, 1 à plein régime
   */
  update(frame, steer, dt, speed = 0) {
    this.hopTime = Math.min(HOP_TIME, this.hopTime + dt)
    const hop = this.hopTime / HOP_TIME

    // Les pneus posent sur le bitume, qui est lui-même 2 cm au-dessus du
    // tracé — sauf le temps d'un bond, où tout le kart décolle.
    this.object.position.copy(frame.position)
      .addScaledVector(frame.normal, 0.02 + HOP_HEIGHT * Math.sin(Math.PI * hop))

    this._basis.makeBasis(frame.right, frame.normal, frame.tangent)
    this._quat.setFromRotationMatrix(this._basis)
    this.object.quaternion.copy(this._quat)

    // Braquage et roulis rattrapent leur consigne : rien ne part d'un coup.
    const follow = Math.min(1, dt * 6)
    this.steer += (steer - this.steer) * follow
    const roll = -this.steer * 0.12 * Math.min(1, speed)
    this.lean += (roll - this.lean) * follow
    this.object.rotateZ(this.lean)
    // Le nez se lève à la détente, pique à la retombée. Dans le repère du
    // kart, une rotation positive autour de l'axe transversal baisse le nez.
    this.object.rotateX(-0.22 * Math.sin(2 * Math.PI * hop))

    this._articulate()
    this._flutter(dt, speed)
    this._repaint(dt)
  }

  /**
   * Monte un équipement sur le kart, et le fait sauter dans la foulée.
   *
   * @param {{object: THREE.Object3D, mount: string}} gear tel que `loadGear` le rend
   */
  equip({ object, mount }) {
    if (this.equipped.has(object.name)) return
    this.equipped.set(object.name, object)
    if (mount === 'flag') this._hoist(object)
    else this.gear.add(object)
    this.hop()
  }

  /**
   * Démonte toute la panoplie : le kart repart nu, et la pioche peut
   * recommencer son tour du catalogue.
   *
   * Les modèles sont rechargés à chaque attribution — rien n'est mis en
   * réserve ici : on rend la géométrie et les matériaux à la carte graphique
   * plutôt que de les laisser s'empiler tour après tour.
   *
   * @returns {boolean} vrai s'il y avait quelque chose à retirer
   */
  strip() {
    if (!this.equipped.size) return false

    for (const object of this.equipped.values()) {
      object.removeFromParent()
      dispose(object)
    }
    this.equipped.clear()

    // Le drapeau reprend son étoffe, que le premier hissage avait effacée.
    for (const child of this.cloth ?? []) child.visible = true
    this.hop()
    return true
  }

  /**
   * Hisse un équipement à la place du drapeau.
   *
   * Il prend l'étoffe au mot : celle-ci s'efface, et l'objet s'installe dans
   * son repère, à son emplacement et à sa taille. Comme c'est le pivot de
   * l'étoffe qui bat — autour de l'axe du mât — il hérite du vent sans qu'on
   * ait à l'animer.
   *
   * La taille est lue sur l'étoffe plutôt que fixée en mètres : la géométrie
   * du kart est exprimée dans les unités de son fichier d'origine, et un
   * équipement normalisé ne saurait pas, seul, de combien s'y réduire.
   */
  _hoist(object) {
    const cloth = this.flag?.cloth
    if (!cloth) return

    // L'étoffe d'origine, retenue au premier hissage : les équipements déjà
    // montés sont eux aussi des enfants du pivot, et les reprendre ici les
    // ferait disparaître au ramassage suivant.
    this.cloth ??= cloth.children.filter((child) => child.isMesh)

    const box = new THREE.Box3()
    for (const child of this.cloth) {
      child.geometry.computeBoundingBox()
      box.union(child.geometry.boundingBox)
      child.visible = false
    }
    if (box.isEmpty()) return

    const size = box.getSize(new THREE.Vector3())
    const span = Math.max(size.x, size.y, size.z)
    object.scale.setScalar(span * FLAG_FILL)

    // Le mât est à l'origine du repère de l'étoffe : il suffit de revenir
    // vers lui, du côté d'où l'étoffe s'écarte.
    const centre = box.getCenter(new THREE.Vector3())
    const width = span * FLAG_FILL
    centre.x = Math.sign(centre.x || 1) * Math.max(0, Math.abs(centre.x) - width * FLAG_OVERLAP)
    object.position.copy(centre)
    cloth.add(object)
  }

  /** Détend le kart : un bond, pour fêter le ramassage. */
  hop() {
    this.hopTime = 0
  }

  /**
   * Change de livrée. La carrosserie ne saute pas d'une couleur à l'autre :
   * elle est rattrapée image par image dans {@link Kart#_repaint}, le temps
   * que la caisse achève d'éclater.
   *
   * @param {string} colour couleur CSS de la charte LMWR
   */
  setLivery(colour) {
    this.livery.set(colour)
  }

  /** Rattrape la livrée visée sur tous les matériaux de carrosserie. */
  _repaint(dt) {
    if (!this.body.length) return
    const follow = Math.min(1, dt * 7)
    for (const material of this.body) {
      if (material.color.equals(this.livery)) continue
      material.color.lerp(this.livery, follow)
    }
  }

  /**
   * Volant et roues avant. Dans le repère du modèle, +Z est le côté droit du
   * kart : les roues braquent donc autour de leur axe vertical d'un angle de
   * même signe que la courbure, et le volant tourne d'autant, mais plus.
   */
  _articulate() {
    for (const wheel of this.wheels) wheel.rotation.y = this.steer * WHEEL_LOCK
    for (const wheel of this.steering) {
      wheel.quaternion.setFromAxisAngle(wheel.userData.axis, this.steer * STEERING_LOCK)
    }
  }

  /**
   * Le drapeau.
   *
   * Le mât se couche vers l'arrière — dans le repère du modèle, +X pointe
   * vers l'arrière, donc c'est une rotation négative autour de Z — et il
   * reste modéré : il plie à la hauteur de coupe, et un angle marqué y
   * dessinerait un coude.
   *
   * L'étoffe, elle, bat autour du mât : une rotation autour de Y, l'axe du
   * mât justement, qui ne la décolle jamais de son point d'accroche. Plus
   * rapide et déphasée par rapport au mât, c'est ce décalage qui donne
   * l'impression de tissu.
   */
  _flutter(dt, speed) {
    if (!this.flag?.pivot) return
    const v = THREE.MathUtils.clamp(speed, 0, 1)
    this.time += dt * (4 + 9 * v)

    this.flag.pivot.rotation.z = -(0.06 + 0.3 * v)
    this.flag.pivot.rotation.x = Math.sin(this.time) * (0.03 + 0.14 * v)
    this.flag.cloth.rotation.y = Math.sin(this.time * 1.7 + 1.1) * (0.08 + 0.45 * v)
    this.flag.cloth.rotation.x = Math.sin(this.time * 2.3 + 0.4) * (0.02 + 0.08 * v)
  }
}
