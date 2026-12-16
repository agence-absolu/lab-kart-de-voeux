import * as THREE from 'three'
import { asset } from '../core/asset.js'

/**
 * Réglages du son des panneaux, modifiables à chaud — c'est cet objet que
 * pilote le lil-GUI, et c'est lui que le bouton « copier » sérialise.
 */
export const AUDIO = {
  /** Distance en deçà de laquelle on est à plein volume, en mètres. */
  fadeFrom: 22,
  /** Distance au-delà de laquelle on n'entend plus rien, en mètres. */
  silenceAt: 55,
  /**
   * Transposition maximale en approche, en rapport de fréquence. La borne
   * grave est sa réciproque — et c'est aussi ce que donne la formule, qui est
   * ici linéaire : s'éloigner descend exactement d'autant que s'approcher
   * monte. Ce n'est donc qu'un garde-fou, pas la forme de l'effet.
   */
  pitchMax: 1.07,
  /**
   * Exagération du Doppler. 1 est la physique ; au-delà, on triche. À
   * l'allure d'un kart, le vrai décalage serait inaudible — d'où ce facteur,
   * qui est la bonne façon de doser l'effet : on multiplie la vitesse, on ne
   * touche pas à la célérité du son.
   */
  dopplerLevel: 3.1,
}

/** Célérité du son dans l'air, en m/s. Physique : ce n'est pas un réglage. */
const SOUND_SPEED = 343

let worklet = null

/**
 * Charge le transpositeur. À appeler une fois, avant de créer le moindre
 * haut-parleur. Renvoie `false` si le navigateur n'a pas d'`AudioWorklet` :
 * on se rabat alors sur la vitesse de lecture, faute de mieux.
 */
export async function prepareDoppler(context) {
  if (worklet !== null) return worklet
  try {
    await context.audioWorklet.addModule(asset('audio/doppler-processor.js'))
    worklet = true
  } catch (error) {
    console.warn('Doppler : pas d’AudioWorklet, repli sur la vitesse de lecture.', error)
    worklet = false
  }
  return worklet
}

/**
 * Le haut-parleur d'un panneau : une source sonore placée dans l'espace, qui
 * ne s'entend qu'en approchant, et dont la hauteur monte quand on s'en
 * rapproche puis chute quand on s'en éloigne.
 *
 * Deux effets distincts, qu'il ne faut pas confondre :
 *
 * - **le niveau** suit la distance, en douceur, de plein volume à
 *   `AUDIO.fadeFrom` jusqu'au silence à `AUDIO.silenceAt` ;
 * - **la hauteur** suit la vitesse radiale. C'est une vraie transposition de
 *   fréquence, à durée constante, faite par l'`AudioWorklet` `doppler` : jouer
 *   la bande son plus vite donnerait un son plus aigu, mais ce serait une
 *   lecture accélérée, pas l'effet Doppler — et l'image s'emballerait avec.
 *
 * Web Audio a retiré le Doppler de son `PannerNode` ; on le refait donc, et on
 * neutralise aussi l'atténuation du panner pour ne pas la compter deux fois.
 *
 * La formule générale, `f' = f (c + v_auditeur) / (c − v_source)`, se réduit
 * ici : les panneaux ne bougent pas, seul l'auditeur se déplace. Il ne reste
 * que le numérateur, `f'/f = 1 − v_radiale / c` — linéaire, donc symétrique
 * et sans dénominateur qui puisse s'annuler. Prendre l'autre branche, celle
 * de la source mobile, exagérerait l'approche et demanderait de brider la
 * vitesse pour éviter que le rapport ne change de signe.
 */
export class Speaker {
  /**
   * @param {THREE.AudioListener} listener
   * @param {THREE.Object3D} host     l'objet qui porte le son
   * @param {HTMLVideoElement} element la vidéo dont on diffuse la bande son
   */
  constructor(listener, host, element) {
    this.listener = listener
    this.element = element
    this.radial = 0
    this.active = false
    this._axis = new THREE.Vector3()

    const context = listener.context

    this.audio = new THREE.PositionalAudio(listener)
    // Le niveau est piloté à la main dans update() — il doit rester réglable
    // à chaud. Rolloff nul : il ne reste au panner que la spatialisation, et
    // ses propres distances n'ont plus d'effet.
    this.audio.setDistanceModel('linear')
    this.audio.setRolloffFactor(0)
    host.add(this.audio)

    this.source = context.createMediaElementSource(element)

    if (worklet) {
      this.shifter = new AudioWorkletNode(context, 'doppler', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      })
      this.ratio = this.shifter.parameters.get('ratio')
      this.source.connect(this.shifter)
      this.audio.setNodeSource(this.shifter)
    } else {
      // Repli : la hauteur suit, mais l'image s'accélère avec.
      element.preservesPitch = false
      this.audio.setNodeSource(this.source)
    }

    this.audio.setVolume(0)
  }

  /** Hors de portée, la source est coupée net : rien ne tourne pour rien. */
  setActive(on) {
    this.active = on
    if (!on) {
      this.audio.setVolume(0)
      this.radial = 0
    }
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} ear position de l'auditeur, en coordonnées monde
   * @param {THREE.Vector3} here position de la source
   * @param {THREE.Vector3} velocity vitesse de l'auditeur, en m/s monde
   */
  update(dt, ear, here, velocity) {
    const distance = ear.distanceTo(here)

    // Niveau : décroissance douce près du panneau, franche en s'éloignant.
    const span = Math.max(1, AUDIO.silenceAt - AUDIO.fadeFrom)
    const fade = THREE.MathUtils.clamp((AUDIO.silenceAt - distance) / span, 0, 1)
    this.audio.setVolume(this.active ? Math.pow(fade, 1.8) : 0)

    // Vitesse radiale : la vitesse de l'auditeur projetée sur l'axe qui le
    // relie au panneau, positive quand on s'éloigne, donc son plus grave.
    // Projeter plutôt que dériver la distance évite de soustraire deux
    // longueurs voisines — à trente mètres, un pas de frame en fait varier
    // quelques centimètres, et le bruit du quotient s'entendrait.
    let raw = 0
    if (distance > 1e-3) {
      this._axis.subVectors(here, ear).divideScalar(distance)
      raw = -velocity.dot(this._axis)
    }
    // Il reste à lisser : l'auditeur est porté par la caméra, qui a son propre
    // ressort et ne se déplace donc pas d'un trait parfaitement régulier.
    this.radial += (raw - this.radial) * Math.min(1, dt * 25)

    const shift = THREE.MathUtils.clamp(
      1 - (this.radial * AUDIO.dopplerLevel) / SOUND_SPEED,
      1 / AUDIO.pitchMax, AUDIO.pitchMax,
    )
    if (this.ratio) this.ratio.setTargetAtTime(shift, this.listener.context.currentTime, 0.05)
    else this.element.playbackRate = shift
  }
}
