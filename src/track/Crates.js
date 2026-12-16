import * as THREE from 'three'
import { BRAND, LIVERIES } from '../core/brand.js'
import { drawAsterisk } from '../core/asterisk.js'
import { Burst } from './Burst.js'

/**
 * Les boîtes à livrée : des caisses en lévitation au-dessus du bitume,
 * frappées de l'astérisque de la marque sur chacune de leurs six faces. Les
 * traverser repeint la carrosserie du kart.
 *
 * Chaque caisse porte la couleur qu'elle donne : ce qu'on voit arriver au
 * loin est ce que le kart portera en sortant. Elles se succèdent dans l'ordre
 * des trois teintes de la charte, si bien qu'aucune ne redonne celle que le
 * kart porte déjà.
 *
 * Le cel-shading n'est pas fait ici : la caisse porte un `MeshToonMaterial`
 * comme tout le reste de la scène, et c'est la passe de contour de
 * {@link CelPipeline} qui lui donne son trait. La texture est peinte à la
 * volée, à partir du chemin vectoriel du logotype : l'astérisque garde ainsi
 * un bord net à toutes les distances.
 */

/** Arête de la caisse, en mètres. Le kart fait 3,4 m de long. */
const SIZE = 2.6
/**
 * Hauteur de lévitation au-dessus du bitume, au repos. Assez basse pour que
 * la caisse soit vraiment traversée par le kart, pas survolée.
 */
const HOVER = 0.6
/** Amplitude et vitesse du flottement vertical. */
const BOB = 0.42
const BOB_RATE = 1.5
/** Durée de l'éclatement, en secondes. */
const POP = 0.34
/** Rayon de ramassage, dans le plan du circuit. */
const PICKUP = (SIZE + 2.2) / 2
/**
 * Anticipation du ramassage, en secondes de trajet. Réglable à chaud depuis le
 * lil-GUI, avec l'ampleur de la gerbe : les deux se jugent ensemble.
 *
 * La caisse ne saute pas quand le kart la touche, mais un peu avant qu'il n'y
 * soit : à pleine vitesse, le kart couvre une douzaine de mètres pendant que
 * la gerbe se déploie, et l'éclatement se jouait donc derrière lui, hors
 * champ. Déclenché en avance, il a le temps de s'ouvrir devant la caméra, et
 * le kart le traverse au lieu de le semer.
 *
 * C'est une durée et non une distance : à l'arrêt l'anticipation est nulle et
 * la caisse se prend au contact, comme avant.
 */
export const CRATES = {
  lead: 0.55,
}
/** Débattement latéral des caisses. Toujours sous le rayon de ramassage. */
const REACH = PICKUP - 0.6
/** Absence de la caisse avant sa réapparition, en secondes. */
const RESPAWN = 7
/**
 * Gerbes d'éclats tenues en réserve. Deux caisses ne sautent jamais en même
 * temps — le kart suit l'axe du tracé — mais une explosion dure plus
 * longtemps que l'écart entre deux caisses prises à pleine vitesse.
 */
const BURSTS = 3

export class Crates {
  /**
   * @param {Circuit} circuit
   * @param {THREE.DataTexture} gradientMap rampe de cel-shading de la scène
   * @param {number} count nombre de caisses réparties sur le tour. Multiple
   *   de trois, pour que le cycle des couleurs se referme au passage de la
   *   ligne et ne serve pas deux fois de suite la même.
   * @param {number} start abscisse de la première caisse, dans [0, 1[. Le
   *   départ est laissé libre : on découvre d'abord le circuit et ses
   *   panneaux, et la première caisse n'arrive qu'ensuite. Les suivantes se
   *   répartissent sur ce qui reste du tour.
   */
  constructor(circuit, gradientMap, count = 6, start = 0) {
    this.group = new THREE.Group()
    this.time = 0

    // Une texture par livrée : six faces identiques, l'astérisque toujours
    // dans la teinte qui tranche le mieux sur le fond.
    const faces = new Map(LIVERIES.map((livery) => {
      const texture = new THREE.CanvasTexture(paintAsterisk(livery))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = 8
      return [livery, texture]
    }))

    // Les gerbes d'éclats, tirées à tour de rôle au passage des caisses.
    this.bursts = Array.from({ length: BURSTS }, () => new Burst(gradientMap))
    this.burst = 0
    for (const burst of this.bursts) this.group.add(burst.group)

    const geometry = new THREE.BoxGeometry(SIZE, SIZE, SIZE)

    this.crates = []
    for (let i = 0; i < count; i++) {
      // Même désordre déterministe que les panneaux : réparties sur le tour,
      // mais jamais alignées au cordeau. Le brouillage ne fait que retarder
      // une caisse, jamais l'avancer : la première doit tomber là où on l'a
      // demandée, pas avant.
      const jitter = Math.abs((Math.sin(i * 37.719) * 43758.5453) % 1)
      const t = start + ((i + jitter * 0.6) / count) * (1 - start)
      const frame = circuit.frameAt(t)
      // Décalées latéralement, mais jamais au-delà du rayon de ramassage :
      // le kart ne se pilote pas, il suit l'axe du tracé. Une caisse plus au
      // large ne serait qu'un décor qu'on ne prendrait jamais.
      const lateral = Math.sin(i * 12.9898) * REACH

      const livery = LIVERIES[i % LIVERIES.length]
      const material = new THREE.MeshToonMaterial({ map: faces.get(livery), gradientMap })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = true
      mesh.position.copy(frame.position)
        .addScaledVector(frame.right, lateral)
        .addScaledVector(frame.normal, HOVER + SIZE / 2)
      this.group.add(mesh)

      this.crates.push({
        mesh,
        material,
        base: mesh.position.y,
        phase: i * 1.37,
        spin: 0.35 + ((i * 7) % 5) * 0.08,
        tilt: 0.22 + ((i * 11) % 4) * 0.06,
        livery,
        state: 'idle',     // idle → popping → gone → idle
        timer: 0,
      })
    }
  }

  /**
   * Fait vivre les caisses et signale celle que le kart vient de traverser.
   *
   * @param {THREE.Vector3} kart position du kart
   * @param {number} dt
   * @param {THREE.Vector3} forward direction de marche, unitaire
   * @param {number} speed vitesse du kart, en m/s
   * @returns {string|null} la livrée délivrée pendant cette image, s'il y en a
   */
  update(kart, dt, forward, speed = 0) {
    this.time += dt
    let taken = null
    const lead = Math.max(0, speed) * CRATES.lead

    for (const burst of this.bursts) burst.update(dt)

    for (const crate of this.crates) {
      if (crate.state === 'idle') {
        if (!taken && this._reached(crate, kart, forward, lead)) {
          crate.state = 'popping'
          crate.timer = 0
          taken = crate.livery
          this._explode(crate)
        }
      } else {
        crate.timer += dt
      }
      this._animate(crate)
    }
    return taken
  }

  /**
   * Tire une gerbe d'éclats à l'endroit de la caisse. Les gerbes sont prises
   * à tour de rôle : la plus ancienne est aussi celle qui a le plus de
   * chances d'être éteinte.
   */
  _explode(crate) {
    this.bursts[this.burst].fire(crate.mesh.position)
    this.burst = (this.burst + 1) % this.bursts.length
  }

  /**
   * Le kart est-il sur le point d'entrer dans la caisse ?
   *
   * Le test est un cylindre couché le long de la marche, et non une sphère :
   * la caisse doit être devant, dans l'axe, et à portée — le `lead` avance
   * son bord avant d'autant de mètres que le kart en couvrira pendant
   * l'explosion. Une caisse qu'on vient de dépasser, elle, est hors du
   * cylindre par l'arrière et ne peut plus se déclencher.
   */
  _reached(crate, kart, forward, lead) {
    const dy = Math.abs(crate.mesh.position.y - kart.y)
    if (dy > SIZE) return false

    const dx = crate.mesh.position.x - kart.x
    const dz = crate.mesh.position.z - kart.z
    // Sans direction de marche, on retombe sur le simple test de distance.
    if (!forward) return Math.hypot(dx, dz) < PICKUP

    const along = dx * forward.x + dz * forward.z
    if (along < -PICKUP || along > PICKUP + lead) return false
    // Écart au rail de marche : ce qui reste une fois la composante avant
    // retirée.
    return Math.hypot(dx - along * forward.x, dz - along * forward.z) < PICKUP
  }

  /**
   * Flottement, rotation lente, et cycle d'éclatement.
   *
   * À l'impact la caisse se dilate en s'effaçant — un éclat franc, sans
   * débris : rien dans ce rendu en aplats ne saurait se briser proprement.
   * Elle revient après coup, pour que le deuxième tour ait encore de quoi
   * repeindre le kart.
   */
  _animate(crate) {
    const { mesh } = crate
    const t = this.time + crate.phase

    mesh.rotation.y = t * crate.spin
    mesh.rotation.x = Math.sin(t * 0.7) * crate.tilt
    mesh.position.y = crate.base + Math.sin(t * BOB_RATE) * BOB

    if (crate.state === 'idle') return

    if (crate.state === 'popping') {
      const k = Math.min(1, crate.timer / POP)
      mesh.scale.setScalar(1 + k * 0.75)
      crate.material.transparent = true
      crate.material.opacity = 1 - k
      if (k < 1) return
      crate.state = 'gone'
      mesh.visible = false
      crate.timer = 0
      return
    }

    if (crate.state === 'gone') {
      if (crate.timer < RESPAWN) return
      crate.state = 'idle'
      crate.material.opacity = 1
      crate.material.transparent = false
      mesh.scale.setScalar(1)
      mesh.visible = true
    }
  }
}

/* --------------------------------------------------------------- texture */

/** Côté de la texture d'une face, en pixels. */
const FACE = 512

/** Part de la face occupée par l'astérisque, en hauteur. */
const STAR_FILL = 0.62

/**
 * L'astérisque LMWR sur le fond d'une livrée.
 *
 * Il est blanc, sauf sur la caisse blanche où il faut bien qu'il tranche : il
 * y reprend le bleu de la marque.
 *
 * @param {string} livery la couleur de fond, et celle que la caisse délivre
 */
function paintAsterisk(livery) {
  const canvas = document.createElement('canvas')
  canvas.width = FACE
  canvas.height = FACE
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = livery
  ctx.fillRect(0, 0, FACE, FACE)

  drawAsterisk(
    ctx, FACE / 2, FACE / 2, FACE * STAR_FILL,
    livery === BRAND.white ? BRAND.blue : BRAND.white,
  )
  return canvas
}
