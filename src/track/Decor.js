import * as THREE from 'three'
import { ROAD_WIDTH } from './Circuit.js'
import { asset } from '../core/asset.js'

/**
 * Le décor de bord de piste : des arbres, et un dirigeable au-dessus.
 *
 * Ce sont des images, pas des volumes — une planche de sprites peints, du
 * même trait encré que le cel-shading du reste. Chacun est un panneau dressé
 * qui pivote vers la caméra autour de la verticale seulement : il ne bascule
 * jamais, et reste donc planté dans le sol quelle que soit la hauteur du
 * regard.
 *
 * **Un seul appel de dessin pour tout le décor.** La planche sert d'atlas :
 * chaque sprite n'est qu'un rectangle de coordonnées dedans, et tous les
 * panneaux tiennent dans une seule géométrie. C'est le vertex shader qui les
 * redresse un à un vers la caméra, à partir de leur point d'ancrage au sol —
 * le faire sur le processeur demanderait de réécrire des milliers de sommets
 * à chaque image.
 *
 * La brume est appliquée à la main : un `ShaderMaterial` ne reçoit pas le
 * `fog` de la scène tout cuit, et sans elle le décor lointain resterait net
 * et coloré devant un horizon noyé de blanc.
 *
 * Le décor passe par le cel-shading comme le reste de la scène : il fournit
 * sa propre version de la passe normales, percée du même seuil d'opacité,
 * pour que le trait suive la silhouette de l'arbre et non le rectangle qui le
 * porte.
 */

/** Les sprites de la planche, et ce qu'ils deviennent sur le circuit. */
const SPRITES = [
  // Rien que des arbres au sol, et le dirigeable au-dessus. La planche en
  // offre bien d'autres — pneus, bottes de paille, gradins, barrières — mais
  // le bord de piste s'en trouvait encombré : le circuit se lit mieux dans
  // une campagne vide.
  //
  // L'arbre feuillu partageait son détourage avec une oriflamme de circuit,
  // plantée devant lui : elle a été effacée de la planche, et le rectangle
  // resserré sur le seul feuillage.
  { name: 'arbre', rect: [423, 77, 118, 117], height: 7.5, band: 'fond', weight: 1 },
  { name: 'palmier', rect: [106, 5, 106, 97], height: 7.0, band: 'fond', weight: 1 },

  { name: 'dirigeable', rect: [1048, 199, 122, 64], height: 14.0, band: 'ciel', weight: 1 },
]

/** Dimensions de la planche, en pixels. */
const ATLAS = { width: 1229, height: 361 }

/**
 * Les bandes de distance, en mètres depuis le bord du bitume. Le décor n'est
 * pas réparti au hasard dans la prairie : ce qui borde la piste est petit et
 * proche, ce qui fait le paysage est grand et loin.
 */
const BANDS = {
  bord:  { from: 3, to: 9 },
  moyen: { from: 18, to: 42 },
  fond:  { from: 50, to: 100 },
  ciel:  { from: 90, to: 190 },
}

/**
 * Part du décor semée à l'intérieur de la boucle plutôt qu'à l'extérieur. Le
 * dedans est plus étroit — le tracé s'y referme — donc il en prend moins.
 */
const INSIDE_SHARE = 0.4
/** Dégagement minimal entre une pièce de décor et le bitume, en mètres. */
const CLEARANCE = ROAD_WIDTH / 2 + 3
/** Essais de replacement avant d'abandonner une pièce tombée sur la piste. */
const TRIES = 6

/** Nombre de pièces posées au sol sur le tour. */
const COUNT = 100
/** Dirigeables sur le tour, et leur altitude en mètres. */
const AIRSHIPS = 3
const AIRSHIP_ALTITUDE = { from: 55, to: 85 }

const DecorShader = {
  vertexShader: /* glsl */`
    attribute vec3 anchor;
    attribute vec2 corner;

    varying vec2 vUv;
    varying float vDepth;

    void main() {
      // Le panneau se redresse vers la caméra autour de la verticale : il
      // garde les pieds au sol, et ne se couche jamais vers un regard haut.
      vec3 toEye = cameraPosition - anchor;
      vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));

      vec3 world = anchor + right * corner.x + vec3(0.0, corner.y, 0.0);
      vec4 view = viewMatrix * vec4(world, 1.0);

      vUv = uv;
      vDepth = -view.z;
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D uMap;
    uniform vec3  uFog;
    uniform vec2  uFogRange;

    varying vec2 vUv;
    varying float vDepth;

    void main() {
      vec4 texel = texture2D(uMap, vUv);
      // Seuil franc plutôt que transparence : le décor garde sa découpe sans
      // rien devoir à l'ordre de dessin.
      if (texel.a < 0.5) discard;

      float haze = smoothstep(uFogRange.x, uFogRange.y, vDepth);
      gl_FragColor = vec4(mix(texel.rgb, uFog, haze), 1.0);
    }
  `,
  normalFragmentShader: /* glsl */`
    uniform sampler2D uMap;

    varying vec2 vUv;
    varying float vDepth;

    void main() {
      // Le même seuil que la passe couleur : c'est la découpe du sprite que
      // le trait doit suivre, pas le rectangle qui le porte.
      if (texture2D(uMap, vUv).a < 0.5) discard;
      // Normale tournée vers l'œil, encodée comme le fait Three.js. Plate à
      // dessein : l'intérieur de l'image est déjà encré, seule sa silhouette
      // mérite un contour.
      gl_FragColor = vec4(0.5, 0.5, 1.0, 1.0);
    }
  `,
}

export class Decor {
  /**
   * @param {Circuit} circuit
   * @param {THREE.Fog} fog la brume de la scène, dont le décor reprend les bornes
   */
  constructor(circuit, fog) {
    const texture = new THREE.TextureLoader().load(asset('images/decor.png'))
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    texture.generateMipmaps = true
    texture.minFilter = THREE.LinearMipmapLinearFilter

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap:      { value: texture },
        uFog:      { value: new THREE.Color(fog.color) },
        uFogRange: { value: new THREE.Vector2(fog.near, fog.far) },
      },
      vertexShader: DecorShader.vertexShader,
      fragmentShader: DecorShader.fragmentShader,
      side: THREE.DoubleSide,
    })

    // Le même redressement, pour la passe normales : le décor y est percé du
    // même seuil d'opacité, et sort une normale constante face à l'œil. Le
    // trait vient donc de la seule silhouette — c'est ce qu'on veut d'une
    // image plate, dont l'intérieur est déjà encré.
    this.normalMaterial = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: texture } },
      vertexShader: DecorShader.vertexShader,
      fragmentShader: DecorShader.normalFragmentShader,
      side: THREE.DoubleSide,
    })

    this.mesh = new THREE.Mesh(build(circuit), this.material)
    this.mesh.userData.normalMaterial = this.normalMaterial
    // Les sommets sont posés dans le repère du monde par le shader : la
    // sphère englobante calculée sur la géométrie au repos ne veut rien dire.
    this.mesh.frustumCulled = false
    this.mesh.castShadow = false
    this.mesh.receiveShadow = false
  }
}

/* ------------------------------------------------------------- semailles */

/**
 * Sème le décor le long du tracé et en construit la géométrie.
 *
 * Le tirage est déterministe : une même graine donne toujours le même
 * paysage. C'est ce qui permet de régler une scène sans qu'elle se remette à
 * bouger sous les yeux à chaque rechargement.
 */
function build(circuit) {
  const random = seeded(20_27)
  // Le dirigeable ne se tire pas avec le reste : il est trop voyant pour se
  // retrouver en nombre au gré du hasard. Il est posé à part, en compte fixe.
  const ground = SPRITES.filter((sprite) => sprite.band !== 'ciel')
  const sky = SPRITES.filter((sprite) => sprite.band === 'ciel')
  const pick = weighted(ground, random)

  const positions = []
  const uvs = []
  const anchors = []
  const corners = []

  const total = COUNT + AIRSHIPS * sky.length
  for (let i = 0; i < total; i++) {
    const flying = i >= COUNT
    const sprite = flying ? sky[(i - COUNT) % sky.length] : pick()
    const band = BANDS[sprite.band]

    // Semis régulier, brouillé : réparti au pur hasard, le décor fait des
    // grappes et laisse des lignes droites entièrement nues.
    const step = flying ? AIRSHIPS * sky.length : COUNT
    const rank = flying ? i - COUNT : i
    const t = (rank + 0.5 + (random() - 0.5) * 0.9) / step
    const frame = circuit.frameAt(t)

    // Les deux côtés du ruban, pas seulement le dehors. À l'intérieur, la
    // boucle se referme sur elle-même : une pièce posée trop loin du bord
    // retomberait sur la portion d'en face, au milieu du bitume. On réessaie
    // plus près, et on renonce plutôt que de planter un arbre sur la piste.
    const inside = !flying && random() < INSIDE_SHARE
    const side = inside ? -circuit.outward : circuit.outward
    const reach = inside ? Math.min(band.to, 40) : band.to

    let anchor = null
    for (let k = 0; k < TRIES && !anchor; k++) {
      const near = band.from + random() * (reach - band.from) * (1 - k / TRIES)
      const candidate = frame.position.clone().addScaledVector(frame.right, (ROAD_WIDTH / 2 + near) * side)
      if (flying || circuit.distanceTo(candidate) > CLEARANCE) anchor = candidate
    }
    if (!anchor) continue

    if (flying) {
      anchor.y = AIRSHIP_ALTITUDE.from + random() * (AIRSHIP_ALTITUDE.to - AIRSHIP_ALTITUDE.from)
    }

    // Un peu de variété de taille, sinon la répétition du même sprite saute
    // aux yeux dès qu'on en voit deux côte à côte.
    const height = sprite.height * (0.85 + random() * 0.3)
    const width = (height * sprite.rect[2]) / sprite.rect[3]
    // Le dirigeable flotte : son point d'ancrage est son centre, pas ses pieds.
    const base = flying ? -height / 2 : 0

    const [rx, ry, rw, rh] = sprite.rect
    const u0 = rx / ATLAS.width
    const u1 = (rx + rw) / ATLAS.width
    // L'image a son origine en haut, la texture en bas : la hauteur se lit à l'envers.
    const v0 = 1 - (ry + rh) / ATLAS.height
    const v1 = 1 - ry / ATLAS.height

    const quad = [
      [-width / 2, base,          u0, v0],
      [ width / 2, base,          u1, v0],
      [-width / 2, base + height, u0, v1],
      [ width / 2, base,          u1, v0],
      [ width / 2, base + height, u1, v1],
      [-width / 2, base + height, u0, v1],
    ]
    for (const [cx, cy, u, v] of quad) {
      // La position compte pour rien : le shader la recalcule depuis l'ancre
      // et le coin. Elle doit seulement exister, Three.js l'exige.
      positions.push(0, 0, 0)
      anchors.push(anchor.x, anchor.y, anchor.z)
      corners.push(cx, cy)
      uvs.push(u, v)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('anchor', new THREE.Float32BufferAttribute(anchors, 3))
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geometry
}

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Tirage pondéré : un cône se répète, une arche se mérite. */
function weighted(list, random) {
  const total = list.reduce((sum, item) => sum + item.weight, 0)
  return () => {
    let roll = random() * total
    for (const item of list) {
      roll -= item.weight
      if (roll <= 0) return item
    }
    return list[list.length - 1]
  }
}
