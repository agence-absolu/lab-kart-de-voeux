import * as THREE from 'three'
import { BRAND } from '../core/brand.js'

/**
 * L'éclat d'une caisse : une poignée de confettis volumiques projetés en
 * étoile, dans les couleurs de la charte.
 *
 * Le rendu est celui du reste de la scène — `MeshToonMaterial` sur la rampe
 * de cel-shading, et la passe de contour de {@link CelPipeline} qui vient
 * cerner chaque éclat. C'est ce trait qui fait l'explosion de bande dessinée :
 * des aplats francs qui gardent leur bord, là où un système de particules en
 * sprites donnerait une poussière molle, étrangère à la planche.
 *
 * Les éclats sont fabriqués une fois et reservent à chaque tir : une caisse
 * repousse toutes les sept secondes, il n'y a aucune raison de rendre puis de
 * reprendre la même géométrie à la carte graphique à chaque fois.
 */

/** Nombre d'éclats par explosion. */
const SHARDS = 28
/** Taille d'un éclat, en mètres : la caisse fait 2,6 m d'arête. */
const SIZE = 0.46
/** Vitesse de projection, en mètres par seconde. */
const SPEED = { min: 9, max: 18 }
/** Poussée verticale ajoutée à la projection, et pesanteur qui la rattrape. */
const LOFT = 5
const GRAVITY = 14

/**
 * Ampleur et durée de la gerbe, modifiables à chaud depuis le lil-GUI.
 *
 * Ces deux-là ne se jugent qu'en roulant : l'explosion est vue de loin, de
 * biais et au passage — une gerbe qui paraît franche à l'arrêt se réduit à
 * trois confettis dès qu'on la croise à 36 m/s. `spread` dilate la gerbe,
 * éclats compris ; `life` la fait durer, ce qui la laisse plus longtemps dans
 * le champ pendant que la caméra la dépasse.
 */
export const BURST = {
  spread: 1.6,
  life: 1.2,
}

/**
 * Les teintes de l'éclat. Les trois livrées de la charte, et deux nuances
 * claires pour que la gerbe pétille au lieu de se lire comme trois paquets.
 */
const CONFETTI = [BRAND.blue, BRAND.coral, BRAND.white, '#ff7b84', '#4a52ff']

export class Burst {
  /**
   * @param {THREE.DataTexture} gradientMap rampe de cel-shading de la scène
   */
  constructor(gradientMap) {
    this.group = new THREE.Group()
    this.group.visible = false
    this.time = Infinity
    this.shards = []

    // Deux formes, alternées : le cube se lit comme un morceau de la caisse,
    // le tétraèdre comme une étincelle. Mélangées, la gerbe n'a pas l'air
    // d'un seul objet répété.
    const shapes = [
      new THREE.BoxGeometry(SIZE, SIZE, SIZE),
      new THREE.TetrahedronGeometry(SIZE * 0.8),
    ]
    this.geometries = shapes
    this.materials = CONFETTI.map((colour) => new THREE.MeshToonMaterial({
      color: new THREE.Color(colour),
      gradientMap,
      transparent: true,
    }))

    for (let i = 0; i < SHARDS; i++) {
      const mesh = new THREE.Mesh(shapes[i % shapes.length], this.materials[i % this.materials.length])
      this.group.add(mesh)
      this.shards.push({
        mesh,
        // Direction répartie en spirale de Fibonacci : les éclats couvrent
        // toute la sphère sans qu'aucun hasard ne laisse de trou.
        direction: fibonacci(i, SHARDS),
        speed: SPEED.min + ((i * 7) % 11) / 10 * (SPEED.max - SPEED.min),
        scale: 0.65 + ((i * 13) % 7) / 7,
        spin: new THREE.Vector3(
          Math.sin(i * 12.9898),
          Math.sin(i * 78.233),
          Math.sin(i * 37.719),
        ).normalize().multiplyScalar(6 + (i % 5)),
      })
    }
  }

  /**
   * Déclenche l'explosion à l'endroit donné.
   *
   * La gerbe est pivotée d'un tir à l'autre : la même poignée d'éclats ne
   * part jamais deux fois dans les mêmes directions.
   *
   * @param {THREE.Vector3} position
   */
  fire(position) {
    this.group.position.copy(position)
    this.group.rotation.set(
      position.x * 0.37 % Math.PI,
      position.z * 0.61 % Math.PI,
      0,
    )
    this.group.visible = true
    this.time = 0
    this._place(0)
  }

  /** @returns {boolean} vrai tant que l'explosion est à l'écran */
  get alive() {
    return this.time < BURST.life
  }

  update(dt) {
    if (!this.alive) return
    this.time += dt
    if (!this.alive) {
      this.group.visible = false
      return
    }
    this._place(this.time)
  }

  /**
   * Pose les éclats à l'instant `t` de l'explosion.
   *
   * Le vol est calculé, pas intégré : l'éclat est à tout moment une fonction
   * de son âge. Une explosion reprise en cours de route ne peut donc pas
   * dériver, et un creux dans la cadence d'images ne disperse pas la gerbe.
   */
  _place(t) {
    // Projection vive puis freinage : la gerbe s'ouvre d'un coup et se
    // suspend, au lieu de s'étaler à vitesse constante.
    const travel = 1 - Math.exp(-4.5 * t)
    const fall = 0.5 * GRAVITY * t * t
    const life = t / BURST.life
    const spread = BURST.spread

    for (const shard of this.shards) {
      const { mesh, direction } = shard
      mesh.position.copy(direction)
        .multiplyScalar((shard.speed * travel * spread) / 4.5)
      mesh.position.y += LOFT * travel * 0.22 - fall

      mesh.rotation.set(shard.spin.x * t, shard.spin.y * t, shard.spin.z * t)
      // Les éclats enflent une fraction de seconde, puis se rétractent
      // jusqu'à disparaître : rien ne reste en suspens à la fin.
      mesh.scale.setScalar(
        shard.scale * spread * Math.sin(Math.min(1, life + 0.12) * Math.PI) * 1.2,
      )
    }

    // L'effacement n'arrive qu'au dernier tiers : avant, la gerbe est franche.
    const fade = THREE.MathUtils.smoothstep(life, 0.62, 1)
    for (const material of this.materials) material.opacity = 1 - fade
  }

  dispose() {
    for (const geometry of this.geometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
  }
}

/**
 * La n-ième direction d'une spirale de Fibonacci sur la sphère, relevée vers
 * le haut : une explosion qui part autant vers le bitume que vers le ciel
 * n'aurait que la moitié de sa gerbe visible.
 */
function fibonacci(i, count) {
  const y = 1 - (2 * i + 1) / count
  const radius = Math.sqrt(Math.max(0, 1 - y * y))
  const angle = i * Math.PI * (3 - Math.sqrt(5))
  return new THREE.Vector3(
    Math.cos(angle) * radius,
    y * 0.6 + 0.35,
    Math.sin(angle) * radius,
  ).normalize()
}
