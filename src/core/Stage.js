import * as THREE from 'three'
import { CelPipeline } from './CelPipeline.js'
import { makeToonGradient } from './toon.js'
import { Sky } from './Sky.js'
import { Greeting } from './Greeting.js'
import { Mountains } from './Mountains.js'

export const ZENITH = '#4b9ae8'
export const HORIZON = '#b9dcf5'
/** La brume d'horizon. Le `fog` de la scène prend la même couleur. */
export const HAZE = '#dceaf2'
export const SKY = HORIZON

/**
 * Frénésie — l'acharnement sur la molette, mesuré par `Scroll` — à partir de
 * laquelle la ruée se montre, et celle où elle s'ouvre en grand. En deçà,
 * rien : ce n'est pas un voile permanent, mais la récompense d'un effort.
 *
 * C'est bien la frénésie et non l'allure qui commande. L'inertie de Lenis
 * tient le kart à plein régime longtemps après le dernier geste : récompenser
 * la vitesse, c'était récompenser le fait d'attendre. Ici, l'effet répond à
 * ce que l'utilisateur fait de ses doigts, et retombe dès qu'il s'arrête.
 */
const RUSH = { from: 0.45, to: 1 }
/**
 * Attaque et retombée de l'effet, en secondes.
 *
 * L'attaque est courte : l'acharnement doit payer tout de suite, sinon la
 * récompense ne se rattache plus au geste. La retombée l'est un peu moins,
 * pour que l'effet ne clignote pas entre deux coups de molette — la réserve
 * de `Scroll`, elle, a déjà son propre temps de fuite.
 */
const RUSH_ATTACK = 0.12
const RUSH_RELEASE = 0.4
/**
 * Déformation maximale du tunnel, telle que la passe l'entend. Volontairement
 * retenue : à plein, la traînée mangeait les pourtours au point qu'on ne
 * lisait plus ni les panneaux ni le bord du bitume.
 */
const RUSH_MAX = 0.45
/** Plafond du ratio de pixels. Voir le constructeur. */
const PIXEL_RATIO_MAX = 1.5
/**
 * Distance du point de fuite devant le kart, en mètres. Assez rapproché pour
 * que l'entonnoir se resserre franchement, et pour qu'il reste sur le tracé
 * en virage plutôt que de partir dans le décor.
 */
const RUSH_AHEAD = 7

/**
 * Le décor technique : rendu, scène, caméra, lumières et post-process.
 * Rien de la logique de circuit ne vit ici.
 */
export class Stage {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    // Le coût du rendu est celui d'une surface : passer de 2 à 1,5 retire 44 %
    // des pixels, et la scène est en aplats — le cel-shading n'a pas de détail
    // fin à perdre. C'est le levier de performance le plus franc.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, PIXEL_RATIO_MAX))
    this.renderer.setSize(innerWidth, innerHeight)
    this.renderer.shadowMap.enabled = true
    // Ombres franches : un seul échantillon, donc pas de pénombre dégradée.
    // C'est le pendant, côté éclairage, des aplats du cel-shading.
    this.renderer.shadowMap.type = THREE.BasicShadowMap
    this.renderer.toneMapping = THREE.NoToneMapping   // le cel-shading veut des aplats stables

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(HAZE)
    this.scene.fog = new THREE.Fog(HAZE, 140, 560)

    this.camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.5, 900)
    this.camera.position.set(0, 8, -14)

    // L'oreille voyage avec la caméra : c'est elle qui situe les sons des
    // panneaux. Son contexte audio démarre suspendu, jusqu'au clic du CTA.
    this.listener = new THREE.AudioListener()
    this.camera.add(this.listener)

    this.gradientMap = makeToonGradient(4)

    const sun = new THREE.DirectionalLight(0xfff6e0, 2.4)
    sun.position.set(60, 90, 40)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    sun.shadow.camera.near = 10
    sun.shadow.camera.far = 200
    // Serré autour du kart : c'est ce qui donne une ombre de contact nette.
    const span = 26
    Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span })
    sun.shadow.camera.updateProjectionMatrix()
    // Juste de quoi éviter l'acné d'ombre sur la prairie. Un décalage plus
    // franc effacerait l'ombre de contact sous le kart, et il se mettrait à
    // flotter au-dessus de la piste.
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.08
    this.scene.add(sun, sun.target)
    this.sun = sun

    this.scene.add(new THREE.HemisphereLight(HORIZON, 0x6b7a52, 1.1))

    this.sky = new Sky({ zenith: ZENITH, horizon: HORIZON, haze: HAZE })
    this.scene.add(this.sky.mesh)

    // Les montagnes encadrent le message : la grande chaîne derrière lui,
    // quelques sommets devant.
    this.mountains = new Mountains(HAZE)
    this.scene.add(this.mountains.mesh)

    // Le message de vœux vit dans la brume, juste devant le dôme.
    this.greeting = new Greeting(HAZE)
    this.scene.add(this.greeting.mesh)

    this.pipeline = new CelPipeline(this.renderer, this.scene, this.camera)

    this._onResize = () => this.resize()
    addEventListener('resize', this._onResize)

    this._focus = new THREE.Vector3()
    this._centre = new THREE.Vector2(0.5, 0.5)
    // Force du tunnel réellement appliquée : elle poursuit la consigne au lieu
    // de la suivre à la lettre, pour ne pas hacher l'effet d'un geste à
    // l'autre.
    this._rush = 0
  }

  /**
   * Règle le flou de bougé sur l'acharnement au scroll.
   *
   * Le point de fuite n'est pas le centre de l'image : c'est un point du
   * monde posé devant le kart, projeté à l'écran. En virage il glisse donc
   * vers l'intérieur, et le tunnel se penche avec le tracé.
   *
   * @param {{position: THREE.Vector3, tangent: THREE.Vector3}} frame repère du
   *   circuit à l'aplomb du kart
   * @param {number} frenzy acharnement sur la molette, de 0 à 1
   * @param {number} dt
   */
  rush(frame, frenzy, dt) {
    const wanted = THREE.MathUtils.smoothstep(frenzy, RUSH.from, RUSH.to) * RUSH_MAX
    const chase = wanted > this._rush ? RUSH_ATTACK : RUSH_RELEASE
    this._rush += (wanted - this._rush) * Math.min(1, dt / chase)

    const strength = this._rush
    if (strength <= 0.002) {
      this.pipeline.setRush(0)
      return
    }

    this._focus.copy(frame.position).addScaledVector(frame.tangent, RUSH_AHEAD)
    this._focus.project(this.camera)
    this._centre.set(this._focus.x * 0.5 + 0.5, this._focus.y * 0.5 + 0.5)
    this.pipeline.setRush(strength, this._centre)
  }

  /** Le soleil suit le kart : l'ombre portée reste dans la carte d'ombre. */
  followWithSun(target) {
    this.sun.target.position.copy(target)
    this.sun.position.set(target.x + 60, target.y + 90, target.z + 40)
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(innerWidth, innerHeight)
    this.pipeline.setSize(innerWidth, innerHeight)
  }

  render(time) {
    this.pipeline.setTime(time)
    this.sky.update(time, this.camera)
    this.mountains.update(this.camera)
    this.greeting.update(time, this.camera)
    this.pipeline.render()
  }
}
