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
   * grave est sa réciproque : s'éloigner descend d'autant que s'approcher
   * monte.
   */
  pitchMax: 1.07,
  /**
   * Célérité du son retenue pour l'effet Doppler, en m/s. Très en dessous des
   * 343 m/s réels : à l'allure d'un kart, le vrai décalage serait inaudible.
   */
  soundSpeed: 110,
}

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
    this.distance = null
    this.radial = 0
    this.active = false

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
      this.distance = null
      this.radial = 0
    }
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} ear position de l'auditeur, en coordonnées monde
   * @param {THREE.Vector3} here position de la source
   */
  update(dt, ear, here) {
    const distance = ear.distanceTo(here)

    // Niveau : décroissance douce près du panneau, franche en s'éloignant.
    const span = Math.max(1, AUDIO.silenceAt - AUDIO.fadeFrom)
    const fade = THREE.MathUtils.clamp((AUDIO.silenceAt - distance) / span, 0, 1)
    this.audio.setVolume(this.active ? Math.pow(fade, 1.8) : 0)

    // Vitesse radiale : positive quand on s'éloigne, donc son plus grave. Elle
    // est lissée, sinon le moindre soubresaut de `dt` s'entendrait.
    const raw = this.distance === null || dt <= 0 ? 0 : (distance - this.distance) / dt
    this.distance = distance
    this.radial += (raw - this.radial) * Math.min(1, dt * 8)

    // La vitesse radiale est bornée avant la division : au-delà de la
    // célérité retenue, le rapport changerait de signe et un rapprochement
    // très rapide se mettrait à sonner grave.
    const radial = Math.max(this.radial, -0.8 * AUDIO.soundSpeed)
    const shift = THREE.MathUtils.clamp(
      AUDIO.soundSpeed / (AUDIO.soundSpeed + radial),
      1 / AUDIO.pitchMax, AUDIO.pitchMax,
    )
    if (this.ratio) this.ratio.setTargetAtTime(shift, this.listener.context.currentTime, 0.05)
    else this.element.playbackRate = shift
  }
}
