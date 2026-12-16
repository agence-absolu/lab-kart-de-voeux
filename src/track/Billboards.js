import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ROAD_WIDTH } from './Circuit.js'
import { VIDEOS } from '../videos.js'
import { Speaker, prepareDoppler } from '../audio/Speaker.js'
import { asset } from '../core/asset.js'

const HEIGHT = 13            // hauteur d'un panneau, en mètres
const MARGIN = 11            // écart entre le bord du bitume et le pied
/** Rotation à appliquer pour que la face imprimée regarde vers +Z. */
const FACING = Math.PI

/** Retrait du bord de l'affiche, pour que le cadre reste visible. */
const SCREEN_INSET = 0.1
/** Décollement de l'écran par rapport à l'affiche, contre le z-fighting. */
const SCREEN_LIFT = 0.04

/** Au-delà, le haut-parleur est coupé net : rien ne tourne pour rien. */
const HEARING_RADIUS = 130

/** Nombre de panneaux sur le tour. */
export const BILLBOARD_COUNT = 20

/**
 * Les panneaux publicitaires qui bordent le circuit, côté extérieur.
 *
 * La structure compte une trentaine de maillages pour cinq couleurs : on les
 * fusionne par matériau, puis chaque couleur devient un `InstancedMesh`. Vingt
 * panneaux ne coûtent donc que cinq appels de dessin au lieu de six cents.
 *
 * Chaque panneau porte en plus son écran — un plan avec sa propre vidéo — et
 * son haut-parleur, qui eux ne peuvent pas être instanciés.
 */
export async function loadBillboards(circuit, gradientMap, listener, count = BILLBOARD_COUNT) {
  const [gltf] = await Promise.all([
    new GLTFLoader().loadAsync(asset('models/billboard.glb')),
    prepareDoppler(listener.context),
  ])
  const prototype = normalise(gltf.scene)

  // Regroupement par couleur : le modèle n'a pas de texture, juste des aplats.
  const byColour = new Map()
  prototype.updateWorldMatrix(true, true)
  prototype.traverse((node) => {
    if (!node.isMesh) return
    const key = node.material.color.getHexString()
    const geo = node.geometry.clone().applyMatrix4(node.matrixWorld)
    // Les attributs doivent concorder pour fusionner : on ne garde que le
    // strict nécessaire au rendu toon.
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name)
    }
    if (!byColour.has(key)) byColour.set(key, [])
    byColour.get(key).push(geo)
  })

  const positions = placements(circuit, count)
  const meshes = []
  let face = null

  for (const [colour, list] of byColour) {
    const merged = mergeGeometries(list, false)
    const material = new THREE.MeshToonMaterial({ color: `#${colour}`, gradientMap })
    // L'affiche est la grande face plane du modèle, et elle est de biais :
    // on la mesure plutôt que de la supposer perpendiculaire.
    if (colour === 'ffffff') face = panelFace(merged)

    const mesh = new THREE.InstancedMesh(merged, material, positions.length)
    mesh.castShadow = true
    mesh.receiveShadow = true
    // Les instances pivotent à chaque image : leur sphère englobante n'a plus
    // de sens, et vingt panneaux ne valent pas la peine d'être cullés.
    mesh.frustumCulled = false
    meshes.push(mesh)
  }

  return new Billboards(meshes, positions, listener, face)
}

/** Les panneaux en place, leur orientation qui suit le kart, leurs écrans. */
class Billboards {
  constructor(meshes, positions, listener, face) {
    this.group = new THREE.Group()
    this.group.add(...meshes)
    this.meshes = meshes
    this.positions = positions
    this.listener = listener
    this.face = face
    this.armed = false
    this.rolling = false

    this._up = new THREE.Vector3(0, 1, 0)
    this._facing = new THREE.Vector3()
    this._right = new THREE.Vector3()
    this._matrix = new THREE.Matrix4()
    this._world = new THREE.Vector3()
    this._wasAt = new THREE.Vector3()
    this._velocity = new THREE.Vector3()
    this._placed = false

    this.screens = positions.map((position, i) => this._screen(position, i))
    this.update(new THREE.Vector3(), 0)
  }

  /**
   * Un écran : un pivot posé au pied du panneau, un plan à hauteur d'affiche,
   * sa vidéo et son haut-parleur. Les films sont repris en boucle quand il y a
   * plus de panneaux que de projets, chacun gardant son propre élément vidéo
   * pour que son son reste attaché à son panneau.
   */
  _screen(position, index) {
    const source = VIDEOS[index % VIDEOS.length]

    const video = document.createElement('video')
    video.src = asset(`videos/${source.file}`)
    video.loop = true
    video.playsInline = true
    video.preload = 'auto'
    // Surtout pas `muted` : l'élément alimente le graphe Web Audio, et le
    // couper ici couperait aussi la source spatialisée. Tous les films de la
    // liste ont une bande son, c'est leur raison d'être sur un panneau.
    video.crossOrigin = 'anonymous'

    const texture = new THREE.VideoTexture(video)
    texture.colorSpace = THREE.SRGBColorSpace

    const { width, height } = this.face
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width - 2 * SCREEN_INSET, height - 2 * SCREEN_INSET),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    )
    mesh.position.copy(this.face.position)
    mesh.quaternion.copy(this.face.quaternion)

    const post = new THREE.Object3D()
    post.position.copy(position)
    post.add(mesh)
    this.group.add(post)

    const speaker = new Speaker(this.listener, post, video)
    return { post, video, speaker, audible: false, title: source.title }
  }

  /**
   * Autorise la lecture. À n'appeler que sur un geste de l'utilisateur — les
   * films ne démarreront qu'au premier coup de molette.
   */
  start() {
    this.armed = true
  }

  /**
   * Tous les films démarrent d'un coup, chacun à un instant tiré au hasard :
   * sans ce décalage, les vingt panneaux joueraient la même image au même
   * moment et le circuit aurait l'air d'un mur d'écrans synchronisés.
   */
  _wake() {
    this.rolling = true
    for (const screen of this.screens) {
      seekRandom(screen.video)
      screen.video.play().catch(() => {})
    }
  }

  /**
   * @param {THREE.Vector3} target le point que les panneaux regardent
   * @param {number} dt
   * @param {number} speed vitesse de défilement, pour le démarrage
   */
  update(target, dt, speed = 0) {
    if (this.armed && !this.rolling && speed > 0) this._wake()

    // La position et la vitesse de l'auditeur se lisent une fois pour tous les
    // panneaux : c'est le même auditeur, et chaque haut-parleur n'a plus qu'à
    // projeter cette vitesse sur son propre axe.
    this.listener.getWorldPosition(this._world)
    if (this._placed && dt > 0) {
      this._velocity.subVectors(this._world, this._wasAt).divideScalar(dt)
    }
    this._wasAt.copy(this._world)
    this._placed = true

    this.positions.forEach((position, i) => {
      this._facing.set(target.x - position.x, 0, target.z - position.z)
      // Kart pile au-dessus du pied : on garde l'orientation précédente.
      if (this._facing.lengthSq() < 1e-6) return
      this._facing.normalize()
      this._right.crossVectors(this._up, this._facing).normalize()
      this._matrix.makeBasis(this._right, this._up, this._facing).setPosition(position)
      for (const mesh of this.meshes) mesh.setMatrixAt(i, this._matrix)

      const screen = this.screens[i]
      if (screen) {
        screen.post.quaternion.setFromRotationMatrix(this._matrix)
        this._tend(screen, position, target, dt)
      }
    })
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true
  }

  /** Ouvre ou coupe le haut-parleur selon la distance, et tient son Doppler à jour. */
  _tend(screen, position, target, dt) {
    const near = this.rolling && position.distanceTo(target) < HEARING_RADIUS
    if (near !== screen.audible) {
      screen.audible = near
      screen.speaker.setActive(near)
    }
    if (!near) return

    screen.speaker.update(dt, this._world, screen.post.position, this._velocity)
  }
}

/**
 * Retrouve l'affiche dans la géométrie du panneau : sa plus grande face plane.
 *
 * On part du plus grand triangle, on rassemble tout ce qui est coplanaire avec
 * lui, et on mesure le rectangle obtenu dans le plan. Le modèle présente son
 * affiche de biais — pas perpendiculaire à son axe — et c'est précisément ce
 * qu'une boîte englobante ne dirait pas.
 *
 * @returns {{position: THREE.Vector3, quaternion: THREE.Quaternion, width: number, height: number}}
 */
function panelFace(geometry) {
  // La fusion renvoie une géométrie indexée : il faut la déplier pour lire
  // les triangles dans l'ordre, sinon on mesure des faces qui n'existent pas.
  const pos = (geometry.index ? geometry.toNonIndexed() : geometry).attributes.position
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const edge1 = new THREE.Vector3()
  const edge2 = new THREE.Vector3()
  const cross = new THREE.Vector3()

  // On ne retient que les faces tournées vers l'avant : le dos du caisson a
  // exactement la même surface que l'affiche, et poserait l'écran derrière.
  let best = { area: 0, normal: new THREE.Vector3(0, 0, 1), point: new THREE.Vector3() }
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i)
    b.fromBufferAttribute(pos, i + 1)
    c.fromBufferAttribute(pos, i + 2)
    cross.crossVectors(edge1.subVectors(b, a), edge2.subVectors(c, a))
    const area = cross.length() / 2
    if (area <= best.area) continue
    const normal = cross.clone().normalize()
    if (normal.z <= 0) continue
    best = { area, normal, point: a.clone() }
  }

  const normal = best.normal
  const offset = normal.dot(best.point)

  // Axes dans le plan de l'affiche : l'horizontale d'abord, puis la verticale.
  const horizontal = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize()
  const vertical = new THREE.Vector3().crossVectors(normal, horizontal).normalize()

  let uMin = Infinity
  let uMax = -Infinity
  let vMin = Infinity
  let vMax = -Infinity
  for (let i = 0; i < pos.count; i++) {
    a.fromBufferAttribute(pos, i)
    if (Math.abs(a.dot(normal) - offset) > 0.05) continue
    const u = a.dot(horizontal)
    const v = a.dot(vertical)
    uMin = Math.min(uMin, u); uMax = Math.max(uMax, u)
    vMin = Math.min(vMin, v); vMax = Math.max(vMax, v)
  }

  const position = new THREE.Vector3()
    .addScaledVector(horizontal, (uMin + uMax) / 2)
    .addScaledVector(vertical, (vMin + vMax) / 2)
    .addScaledVector(normal, offset + SCREEN_LIFT)

  const quaternion = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(horizontal, vertical, normal),
  )

  return { position, quaternion, width: uMax - uMin, height: vMax - vMin }
}

/** Place la lecture à un instant quelconque du film, une fois sa durée connue. */
function seekRandom(video) {
  const seek = () => { video.currentTime = Math.random() * (video.duration || 0) * 0.95 }
  if (video.readyState >= 1) seek()
  else video.addEventListener('loadedmetadata', seek, { once: true })
}

/** Recentre le modèle sur son pied, à l'échelle voulue, face vers +Z. */
function normalise(raw) {
  const box = new THREE.Box3().setFromObject(raw)
  const size = box.getSize(new THREE.Vector3())
  const centre = box.getCenter(new THREE.Vector3())

  const inner = new THREE.Group()
  inner.add(raw)
  raw.position.set(-centre.x, -box.min.y, -centre.z)
  inner.scale.setScalar(HEIGHT / size.y)
  inner.rotation.y = FACING

  const prototype = new THREE.Group()
  prototype.add(inner)
  return prototype
}

/**
 * Place les pieds le long du tracé, tous du côté extérieur — c'est là que la
 * caméra regarde le plus en virage — avec un décalage pseudo-aléatoire mais
 * déterministe : alignés au cordeau, ils trahiraient leur régularité à chaque
 * ligne droite.
 */
function placements(circuit, count) {
  const offset = (ROAD_WIDTH / 2 + MARGIN) * circuit.outward
  const positions = []

  for (let i = 0; i < count; i++) {
    const frame = circuit.frameAt(billboardAt(i, count))
    positions.push(frame.position.clone().addScaledVector(frame.right, offset))
  }
  return positions
}

/**
 * L'abscisse du n-ième panneau sur le tour, dans [0, 1[.
 *
 * Répartition régulière, légèrement brouillée : une rangée au cordeau se
 * verrait. C'est une fonction pure, et non une liste rendue par le
 * chargement : les caisses se posent avant que les panneaux soient arrivés,
 * et elles ont besoin de savoir où ils tomberont.
 *
 * @param {number} i
 * @param {number} [count]
 */
export function billboardAt(i, count = BILLBOARD_COUNT) {
  const jitter = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.5
  return (i + 0.5 + jitter) / count
}
