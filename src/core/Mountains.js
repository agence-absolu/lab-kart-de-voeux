import * as THREE from 'three'
import { asset } from './asset.js'

/**
 * Les montagnes de l'arrière-plan.
 *
 * Deux massifs peints, repris en nombre tout autour de l'horizon. Comme le
 * dôme de ciel et le bandeau de vœux, ils sont **ancrés sur la caméra** : on
 * ne s'en approche jamais, et leur distance au bandeau ne change donc pas. Ce
 * sont ces distances qui décident du plan, une fois pour toutes — la grande
 * chaîne passe derrière le texte, les quelques sommets isolés passent devant.
 * Fixées dans le monde, les montagnes se seraient mises à doubler le message
 * puis à se laisser rattraper, au gré du tour.
 *
 * Elles ne reçoivent pas le trait du cel-shading : à cette distance, la passe
 * de contour l'efface de toute façon, et la planche est déjà encrée. La brume
 * n'est pas celle de la scène non plus, qui les effacerait entièrement — son
 * dernier plan s'arrête bien avant elles. Elles ont la leur, dosée pour les
 * poser dans le lointain sans les y dissoudre.
 */

/** Les deux massifs de la planche, et leurs dimensions en pixels. */
const MASSIFS = [
  { rect: [6, 6, 604, 183] },
  { rect: [616, 6, 684, 196] },
]
const ATLAS = { width: 1536, height: 208 }

/**
 * Les deux rangs. Le rayon décide du plan : le bandeau de vœux est à 620 m,
 * le dôme de ciel à 760.
 */
const RANGES = [
  {
    name: 'chaine',
    radius: 710,     // derrière le texte, devant le ciel
    count: 22,       // assez pour fermer le tour sans trou
    height: 148,
    spread: 0.3,     // écart de taille d'un massif à l'autre
    veil: 0.46,
    lift: -16,       // le pied s'enfonce sous l'horizon
  },
  {
    name: 'avant-postes',
    radius: 505,     // devant le texte
    count: 7,        // des sommets isolés, pas une barrière
    // Bas à dessein : ils effleurent le pied des lettres sans jamais monter
    // jusqu'à les couper.
    height: 42,
    spread: 0.26,
    veil: 0.3,
    lift: -6,
  },
]

const MountainShader = {
  vertexShader: /* glsl */`
    uniform vec3 uOrigin;

    attribute vec3 anchor;
    attribute vec2 corner;
    attribute float veil;

    varying vec2 vUv;
    varying float vVeil;
    varying float vHeight;

    void main() {
      // Le massif se redresse vers la caméra autour de la verticale, depuis
      // un point d'ancrage qui voyage avec elle.
      vec3 base = anchor + uOrigin;
      vec3 toEye = cameraPosition - base;
      vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));

      vec3 world = base + right * corner.x + vec3(0.0, corner.y, 0.0);

      vUv = uv;
      vVeil = veil;
      vHeight = uv.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D uMap;
    uniform vec3 uHaze;

    varying vec2 vUv;
    varying float vVeil;
    varying float vHeight;

    void main() {
      vec4 texel = texture2D(uMap, vUv);
      if (texel.a < 0.5) discard;

      // Le pied des massifs est plus noyé que leur crête : c'est ce qui les
      // fait sortir du banc de brume au lieu d'être posés dessus.
      float haze = vVeil * mix(1.25, 0.72, smoothstep(0.0, 0.8, vHeight));
      gl_FragColor = vec4(mix(texel.rgb, uHaze, clamp(haze, 0.0, 1.0)), 1.0);
    }
  `,
}

export class Mountains {
  /**
   * @param {string} haze la couleur de brume de la scène
   */
  constructor(haze) {
    const texture = new THREE.TextureLoader().load(asset('images/mountains.png'))
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap:    { value: texture },
        uHaze:   { value: new THREE.Color(haze) },
        uOrigin: { value: new THREE.Vector3() },
      },
      vertexShader: MountainShader.vertexShader,
      fragmentShader: MountainShader.fragmentShader,
      side: THREE.DoubleSide,
    })

    this.mesh = new THREE.Mesh(build(), this.material)
    this.mesh.frustumCulled = false
    // Rien à cerner : la planche est déjà encrée, et la passe de contour
    // n'aurait de toute façon que des rectangles à se mettre sous la dent.
    this.mesh.userData.skipNormals = true
    // Après le ciel, avant le décor et le circuit.
    this.mesh.renderOrder = 0
  }

  /** Les massifs suivent la caméra : on ne doit jamais pouvoir les atteindre. */
  update(camera) {
    this.material.uniforms.uOrigin.value.set(camera.position.x, 0, camera.position.z)
  }
}

/* ------------------------------------------------------------- géométrie */

function build() {
  const random = seeded(1_975)
  const positions = []
  const anchors = []
  const corners = []
  const veils = []
  const uvs = []

  for (const range of RANGES) {
    for (let i = 0; i < range.count; i++) {
      // Répartition régulière puis brouillée : au pur hasard, la chaîne
      // s'ouvre d'un côté et s'entasse de l'autre.
      const angle = ((i + (random() - 0.5) * 0.55) / range.count) * Math.PI * 2
      const anchor = new THREE.Vector3(
        Math.sin(angle) * range.radius,
        range.lift,
        Math.cos(angle) * range.radius,
      )

      const massif = MASSIFS[i % MASSIFS.length]
      const [rx, ry, rw, rh] = massif.rect
      const height = range.height * (1 - range.spread / 2 + random() * range.spread)
      // Les massifs se recouvrent largement : c'est ce chevauchement qui
      // donne une chaîne continue plutôt qu'un chapelet de pyramides.
      const width = ((height * rw) / rh) * 1.35

      const u0 = rx / ATLAS.width
      const u1 = (rx + rw) / ATLAS.width
      const v0 = 1 - (ry + rh) / ATLAS.height
      const v1 = 1 - ry / ATLAS.height
      // Un massif sur deux est retourné : deux dessins suffisent alors à
      // meubler le tour sans qu'on y reconnaisse une répétition.
      const flip = random() < 0.5
      const [ua, ub] = flip ? [u1, u0] : [u0, u1]

      const quad = [
        [-width / 2, 0,      ua, v0],
        [ width / 2, 0,      ub, v0],
        [-width / 2, height, ua, v1],
        [ width / 2, 0,      ub, v0],
        [ width / 2, height, ub, v1],
        [-width / 2, height, ua, v1],
      ]
      for (const [cx, cy, u, v] of quad) {
        positions.push(0, 0, 0)
        anchors.push(anchor.x, anchor.y, anchor.z)
        corners.push(cx, cy)
        veils.push(range.veil)
        uvs.push(u, v)
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('anchor', new THREE.Float32BufferAttribute(anchors, 3))
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2))
  geometry.setAttribute('veil', new THREE.Float32BufferAttribute(veils, 1))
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
