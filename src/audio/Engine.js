import * as THREE from 'three'
import { asset } from '../core/asset.js'

/**
 * Réglages du moteur, modifiables à chaud — c'est cet objet que pilote le
 * lil-GUI, et c'est lui que le bouton « copier » sérialise.
 */
export const ENGINE = {
  /**
   * Niveau de référence du moteur, avant la modulation par la vitesse. Réglé
   * assez bas pour que le ronron se tienne sous les panneaux sans les couvrir.
   * La boucle est gravée avec sa dynamique d'origine, bien plus discrète que
   * celle d'avant : le niveau de référence la rattrape ici plutôt que dans le
   * fichier, pour ne pas écraser le son à l'encodage.
   */
  volume: 0.25,
  /** Vitesse de lecture au ralenti, puis à plein régime. */
  pitchIdle: 0.8,
  pitchFull: 2.61,
  /**
   * Courbure de la montée en régime. À 1 le régime suivrait la vitesse tout
   * droit ; au-dessus, il traîne dans le bas et ne se donne qu'au bout — il
   * faut s'acharner sur la molette pour entendre le haut du compte-tours.
   */
  pitchCurve: 6,
  /**
   * Vitesse à laquelle le régime rattrape sa cible, en fractions par seconde.
   * C'est l'inertie du moteur : basse, le kart prend ses tours lentement et
   * les garde un instant après qu'on a lâché.
   */
  pitchLag: 1.1,
  /** Part du niveau qui reste au ralenti : le reste suit la vitesse. */
  floor: 0.55,
}

/**
 * Le moteur du kart.
 *
 * Une boucle de ralenti, transposée par la vitesse de lecture. On ne cherche
 * pas ici la rigueur du Doppler des panneaux : un moteur qui monte dans les
 * tours **est** une lecture accélérée, l'accélération de la bande est
 * l'effet, pas un artefact à corriger.
 *
 * Le son n'est pas spatialisé. Le moteur est celui qu'on pilote, pas un objet
 * qu'on croise : la caméra lui colle au train d'un bout à l'autre du tour, et
 * le promener dans le champ stéréo ne ferait que le déplacer sans raison.
 * Il reste malgré tout branché sur l'écoute de la scène, donc le volume
 * général de l'opt-in le coupe comme le reste.
 */
export class Engine {
  /**
   * @param {THREE.AudioListener} listener
   * @param {AudioBuffer} buffer la boucle de ralenti
   */
  constructor(listener, buffer) {
    this.audio = new THREE.Audio(listener)
    this.audio.setBuffer(buffer)
    this.audio.setLoop(true)
    this.audio.setVolume(0)
    this.rate = ENGINE.pitchIdle
    this.running = false
  }

  /**
   * Arme le moteur. À n'appeler que sur un geste de l'utilisateur : avant
   * cela, le contexte audio est suspendu et rien ne sortirait.
   *
   * La lecture, elle, ne démarre qu'au premier niveau non nul — inutile de
   * faire tourner une source pour un silence.
   */
  start() {
    this.running = true
  }

  /**
   * @param {number} dt
   * @param {number} speed vitesse normalisée, 0 à l'arrêt, 1 à plein régime
   */
  update(dt, speed) {
    if (!this.running) return

    // Le ralenti s'entend déjà ; le reste du niveau monte avec les tours.
    const level = ENGINE.volume * (ENGINE.floor + (1 - ENGINE.floor) * speed)
    if (level <= 0) {
      if (this.audio.isPlaying) this.audio.pause()
      return
    }
    if (!this.audio.isPlaying) this.audio.play()

    // Le régime ne suit pas la vitesse au pas : il la suit courbée, pour que
    // le haut du compte-tours se mérite.
    const revs = Math.pow(THREE.MathUtils.clamp(speed, 0, 1), ENGINE.pitchCurve)
    const target = THREE.MathUtils.lerp(ENGINE.pitchIdle, ENGINE.pitchFull, revs)
    // La vitesse de lecture est rattrapée, jamais posée d'un coup : le
    // défilement peut s'arrêter net sous le doigt, pas un moteur.
    this.rate += (target - this.rate) * Math.min(1, dt * ENGINE.pitchLag)
    this.audio.setPlaybackRate(this.rate)
    this.audio.setVolume(level)
  }
}

/**
 * Charge la boucle de ralenti. Renvoie `null` si le fichier manque : la
 * balade se passe d'un moteur, elle ne doit pas s'arrêter pour lui.
 *
 * @param {THREE.AudioListener} listener
 * @returns {Promise<Engine|null>}
 */
export async function loadEngine(listener) {
  try {
    const buffer = await new THREE.AudioLoader().loadAsync(asset('audio/engine-idle.mp3'))
    return new Engine(listener, buffer)
  } catch (error) {
    console.warn('Moteur : boucle de ralenti introuvable.', error)
    return null
  }
}
