import * as THREE from 'three'
import { BRAND, brandFontReady } from './brand.js'

/**
 * Le message de vœux, en bandeau défilant tout autour de l'horizon.
 *
 * Ce n'est ni un calque HTML ni un panneau : c'est un anneau — un cylindre
 * ouvert, vu de l'intérieur — centré sur la caméra et posé à la hauteur où le
 * dôme de ciel bascule dans sa brume (voir {@link Sky}). Rien n'a donc besoin
 * de s'orienter : quel que soit le virage, quelle que soit la direction prise,
 * il y a toujours du bandeau devant soi, toujours à la même distance.
 *
 * Le texte fait exactement un tour de l'anneau : la texture se referme sur
 * elle-même sans raccord, et il suffit de faire glisser ses coordonnées pour
 * que le message défile comme un ruban de bord de piste.
 *
 * Deux membres de phrase — « course circuitez » — sortent du bleu de la
 * charte pour son corail : c'est le seul accent du bandeau, et le jeu de mots
 * porte dessus.
 *
 * La brume n'est pas subie : le shader la peint lui-même, du bas du bandeau
 * vers le haut. Le pied des lettres se dissout dans le brouillard, leur haut
 * ressort dans le bleu — c'est ce dégradé, sur la couleur comme sur
 * l'opacité, qui soude le texte au ciel au lieu de l'y coller.
 */

/** Rayon de l'anneau, en mètres. Sous le rayon du dôme de ciel (760). */
const RADIUS = 620
/** Hauteur à laquelle la ligne de base des lettres doit affleurer l'horizon. */
const BASELINE_ALTITUDE = 16
/** Vitesse de défilement, en tours de texture par seconde. */
const SPEED = 0.026
/**
 * Délai, en secondes, entre le départ et l'entrée du premier mot dans le
 * champ. Court, mais pas nul : le temps que le regard quitte le splash.
 */
const CUE_DELAY = 2.5

/**
 * Le message, découpé en membres de phrase : chacune porte sa couleur de la
 * charte, le bleu par défaut.
 */
const SEGMENTS = [
  { text: 'Pour 2027, ' },
  { text: 'course circuitez', colour: BRAND.coral },
  { text: ' le bruit ambiant avec le groupe LMWR' },
]

const GreetingShader = {
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D uMap;
    uniform vec3  uHaze;
    uniform float uOffset;
    uniform float uFoot;
    uniform float uHead;
    uniform float uOpacity;

    varying vec2 vUv;

    void main() {
      // Pas de fract() ici : c'est le mode de répétition de la texture qui
      // boucle. Replier les coordonnées à la main casserait les dérivées au
      // raccord, et le mipmapping y tracerait une couture floue.
      //
      // L'anneau est vu de l'intérieur : son axe horizontal s'y lit à
      // l'envers. On le retourne ici plutôt que de peindre le canevas en
      // miroir, où plus rien ne serait lisible à la relecture.
      vec2 uv = vec2(uOffset - vUv.x, vUv.y);
      vec4 texel = texture2D(uMap, uv);
      if (texel.a < 0.004) discard;

      // Le brouillard est dense au pied des lettres et s'éclaircit vers leur
      // haut : le message paraît émerger de la brume, pas flotter devant.
      // Les bornes suivent la ligne de base et la hauteur de capitale — un
      // dégradé étalé sur tout l'anneau délaverait le bleu jusque dans les
      // hampes.
      float veil = mix(0.6, 0.0, smoothstep(uFoot, uHead - 0.06, vUv.y));
      // Les lisières du bandeau se dissolvent : aucune arête franche ne doit
      // trahir le cylindre, et le pied des lettres doit avoir disparu avant
      // que la prairie ne les recoupe.
      float edge = smoothstep(uFoot - 0.17, uFoot + 0.05, vUv.y)
                 * (1.0 - smoothstep(0.92, 1.0, vUv.y));

      gl_FragColor = vec4(mix(texel.rgb, uHaze, veil), texel.a * edge * uOpacity);
    }
  `,
}

export class Greeting {
  /**
   * @param {string} haze la couleur de brume de la scène — la même que le `fog`
   */
  constructor(haze) {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap:     { value: null },
        uHaze:    { value: new THREE.Color(haze) },
        uOffset:  { value: 0 },
        uFoot:    { value: 0.26 },
        uHead:    { value: 0.72 },
        uOpacity: { value: 1 },
      },
      vertexShader: GreetingShader.vertexShader,
      fragmentShader: GreetingShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      // Vu de l'intérieur : c'est la face interne du cylindre qui porte le texte.
      side: THREE.BackSide,
      fog: false,
    })

    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material)
    // Après le ciel et les montagnes, avant tout le reste du décor : le
    // message se lit par-dessus la chaîne, qui est pourtant derrière lui.
    this.mesh.renderOrder = 1
    // Même raison que pour le ciel : un texte de brume n'a pas de contour.
    this.mesh.userData.skipNormals = true
    this.mesh.frustumCulled = false

    this.shift = 0
    this._build()
    // La police n'arrive qu'après le premier rendu, et la phrase n'a alors ni
    // la même longueur ni la même hauteur : on refait tout quand elle est là.
    brandFontReady().then(() => this._build())
  }

  /** L'anneau suit la caméra : on ne doit jamais pouvoir en atteindre le bord. */
  update(time, camera) {
    this.mesh.position.set(camera.position.x, this.altitude, camera.position.z)
    this.material.uniforms.uOffset.value = time * SPEED + this.shift
  }

  /**
   * Cale le défilement pour que la phrase entre par la droite peu après le
   * départ : sans ce recalage, le bandeau tourne depuis le chargement de la
   * page et l'on prend le message en cours de route, souvent par le milieu.
   *
   * Le cap de la caméra donne la coordonnée de texture qu'on a droit devant
   * soi ; on y ajoute la demi-ouverture du champ pour viser le bord droit de
   * l'écran, et c'est là qu'on veut voir arriver le premier mot.
   *
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} delay secondes avant l'entrée du premier mot
   */
  cue(camera, delay = CUE_DELAY) {
    const forward = camera.getWorldDirection(new THREE.Vector3())
    // Convention du cylindre de Three.js : la coordonnée 0 regarde vers +Z,
    // et elle croît dans le sens des x positifs.
    const ahead = Math.atan2(forward.x, forward.z) / (2 * Math.PI)
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect)
    const rightEdge = ahead + half / (2 * Math.PI)

    // Le texte est centré sur le tour : il commence à cette abscisse.
    const start = (1 - FILL) / 2
    const now = performance.now() / 1000
    this.shift = start + rightEdge - (now + delay) * SPEED
  }

  /**
   * Cuit la texture, puis en déduit la géométrie.
   *
   * C'est le canevas qui commande : sa largeur vaut un tour d'anneau, et sa
   * hauteur découle du corps de la police. La hauteur du bandeau se lit donc
   * dans son rapport de forme, et l'altitude s'en déduit pour que la ligne de
   * base tombe sur l'horizon. Rien n'est à régler à la main si le message
   * change de longueur.
   */
  _build() {
    const tile = paint()
    const circumference = 2 * Math.PI * RADIUS
    const band = (circumference * tile.canvas.height) / tile.canvas.width

    this.material.uniforms.uMap.value?.dispose()
    const texture = new THREE.CanvasTexture(tile.canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.wrapS = THREE.RepeatWrapping
    texture.anisotropy = 16
    this.material.uniforms.uMap.value = texture

    // Coordonnée verticale de l'anneau : 0 au pied du bandeau, 1 à sa crête.
    const foot = 1 - tile.baseline / tile.canvas.height
    const head = foot + (0.72 * tile.size) / tile.canvas.height
    this.material.uniforms.uFoot.value = foot
    this.material.uniforms.uHead.value = head

    this.altitude = BASELINE_ALTITUDE + band * (0.5 - foot)

    this.mesh.geometry.dispose()
    this.mesh.geometry = new THREE.CylinderGeometry(RADIUS, RADIUS, band, 192, 1, true)
  }
}

/* ------------------------------------------------------------- typographie */

/** Largeur de la texture, en pixels. Elle couvre un tour complet d'anneau. */
const TOUR = 6144
/** Part de la circonférence occupée par le texte ; le reste est l'entre-deux. */
const FILL = 0.9
/**
 * Condensation horizontale des lettres.
 *
 * Le message fait exactement un tour : à largeur imposée, resserrer les
 * lettres est le seul moyen de les grandir. C'est aussi la lettre des
 * bandeaux de bord de piste, haute et étroite.
 */
const CONDENSE = 0.82
/** Épaissit le tracé : la Jost variable s'arrête à 700, le trait va plus loin. */
const WEIGHT = 0.075
/** Hauteur de la texture, en corps de police. Le reste accueille la brume. */
const LEADING = 1.55
/** Position de la ligne de base dans la hauteur de la texture. */
const BASELINE = 0.74

/**
 * Peint le message sur un canevas aussi large que le tour de l'anneau.
 *
 * La typographie est celle des titres de lmwr.fr : Jost en graisse maximale,
 * capitales, resserrées, dans le bleu de la charte. Le corps n'est pas choisi
 * — il est déduit, pour que la phrase occupe la part voulue du tour — et la
 * hauteur du canevas en découle. Ce qui reste accueille le point du
 * logotype, qui sert de respiration entre deux passages.
 *
 * @returns {{canvas: HTMLCanvasElement, size: number, baseline: number}}
 */
function paint() {
  const font = (size) => `700 ${size}px "${BRAND.font}", system-ui, sans-serif`
  const labels = SEGMENTS.map((part) => part.text.toLocaleUpperCase('fr'))

  // Mesure à taille connue, puis règle de trois : une seule mesure suffit.
  const ruler = document.createElement('canvas').getContext('2d')
  ruler.font = font(100)
  ruler.letterSpacing = '-3.5px'
  const size = (TOUR * FILL * 100) / (ruler.measureText(labels.join('')).width * CONDENSE)

  const height = Math.round(size * LEADING)
  const baseline = Math.round(height * BASELINE)

  const canvas = document.createElement('canvas')
  canvas.width = TOUR
  canvas.height = height
  const ctx = canvas.getContext('2d')

  // Largeur utile dans le repère condensé : tout se place dedans, et la
  // transformation resserre l'ensemble d'un bloc.
  const span = TOUR / CONDENSE
  ctx.setTransform(CONDENSE, 0, 0, 1, 0, 0)
  ctx.font = font(size)
  ctx.letterSpacing = `${-0.035 * size}px`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  // La Jost variable s'arrête à 700 : on repasse le tracé au trait avant de
  // le remplir, et la lettre y gagne la graisse qui manque à la fonte.
  ctx.lineWidth = size * WEIGHT
  ctx.lineJoin = 'round'

  const widths = labels.map((label) => ctx.measureText(label).width)
  let x = (span - widths.reduce((a, b) => a + b, 0)) / 2

  labels.forEach((label, i) => {
    const colour = SEGMENTS[i].colour ?? BRAND.blue
    ctx.fillStyle = colour
    ctx.strokeStyle = colour
    ctx.strokeText(label, x, baseline)
    ctx.fillText(label, x, baseline)
    x += widths[i]
  })

  // Le point du logotype LMWR, posé au raccord — à cheval sur les deux bords,
  // il se recolle de lui-même quand la texture boucle.
  const dot = size * 0.1
  ctx.fillStyle = BRAND.blue
  ctx.beginPath()
  ctx.arc(0, baseline - dot, dot, 0, Math.PI * 2)
  ctx.arc(span, baseline - dot, dot, 0, Math.PI * 2)
  ctx.fill()

  return { canvas, size, baseline }
}
