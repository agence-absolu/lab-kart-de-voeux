import Lenis from 'lenis'

/**
 * Le scroll est la seule commande du jeu. Lenis lui donne son inertie : on
 * relâche la molette et le kart continue sur sa lancée avant de s'arrêter.
 *
 * La page fait plusieurs tours de haut, et on reboucle aux extrémités : le
 * circuit étant fermé, le raccord est invisible.
 */
// Deux centimètres de piste par pixel de molette : une molette tranquille
// (~500 px/s) donne une quarantaine de km/h, l'allure d'un kart et pas celle
// d'une formule. La longueur de page en découle, ce qui garde le réglage juste
// si le tracé est agrandi.
const LAPS_PER_PAGE = 3
const METRES_PER_PIXEL = 0.02

/**
 * La frénésie : à quel point l'utilisateur s'acharne sur sa molette, entre 0
 * et 1. C'est elle qui déclenche le flou de vitesse — pas l'allure, qui peut
 * rester haute toute seule sur l'inertie de Lenis.
 *
 * Chaque geste verse une impulsion dans une réserve qui fuit en continu. La
 * mesure récompense donc une **cadence** tenue, pas une vitesse ni un geste
 * ample : `perEvent` plafonne ce qu'un seul geste peut verser, sans quoi un
 * unique grand coup de trackpad vaudrait vingt coups de molette.
 *
 * La fuite a deux régimes, et c'est ce qui donne son caractère à l'effet. Tant
 * qu'on pousse, elle est lente (`decay`) : la réserve a de la mémoire, et
 * l'effort se cumule d'un geste au suivant. Dès qu'on lâche — plus rien
 * pendant `lull` —, elle s'accélère (`fall`) et la réserve se vide en une
 * demi-seconde. Long à mériter, prompt à perdre.
 *
 * `full` est la réserve qui vaut une frénésie pleine, et c'est le curseur de
 * sensibilité : l'augmenter demande de s'acharner plus longtemps.
 */
export const FRENZY = {
  perEvent: 190,   // pixels retenus d'un geste, au plus
  decay: 1.6,      // constante de temps de la fuite sous l'effort, en secondes
  fall: 0.45,      // constante de temps de la fuite une fois qu'on a lâché
  lull: 0.2,       // silence au bout duquel on considère qu'on a lâché
  full: 20000,     // réserve correspondant à une frénésie pleine
}
/** Pixels que vaut une ligne, quand la molette compte en lignes. */
const LINE_HEIGHT = 16

export class Scroll {
  /**
   * @param {HTMLElement} trackElement la colonne vide qui donne sa hauteur à la page
   * @param {number} lapLength longueur d'un tour, en mètres
   */
  constructor(trackElement, lapLength) {
    this.pixelsPerLap = lapLength / METRES_PER_PIXEL
    this.element = trackElement
    this.element.style.height = `${Math.round(LAPS_PER_PAGE * this.pixelsPerLap)}px`

    this.lenis = new Lenis({
      lerp: 0.075,          // inertie longue : la balade reste douce
      wheelMultiplier: 1.1,
      touchMultiplier: 1.6,
      smoothWheel: true,
    })

    this.progress = 0       // tours parcourus (fraction), non borné
    this.speed = 0          // tours par seconde, lissé
    this.frenzy = 0         // acharnement sur la molette, de 0 à 1
    this._lastScroll = 0
    this._impulse = 0
    this._quiet = 0
    this._touchAt = null
    this._max = 1

    this.lenis.on('scroll', () => this._wrap())

    // On écoute les gestes bruts, et non le défilement qui en résulte : c'est
    // l'effort de l'utilisateur qu'on mesure, pas la glissade qui le suit.
    addEventListener('wheel', (event) => {
      const unit = event.deltaMode === 1 ? LINE_HEIGHT : event.deltaMode === 2 ? innerHeight : 1
      this._feed(Math.abs(event.deltaY) * unit)
    }, { passive: true })

    addEventListener('touchstart', (event) => {
      this._touchAt = event.touches[0]?.clientY ?? null
    }, { passive: true })

    addEventListener('touchmove', (event) => {
      const y = event.touches[0]?.clientY
      if (y === undefined) return
      if (this._touchAt !== null) this._feed(Math.abs(y - this._touchAt))
      this._touchAt = y
    }, { passive: true })
  }

  /** Verse l'impulsion d'un geste dans la réserve, plafonnée. */
  _feed(pixels) {
    this._impulse += Math.min(pixels, FRENZY.perEvent)
    this._quiet = 0
  }

  /** Reboucle discrètement quand on atteint le haut ou le bas de la page. */
  _wrap() {
    const max = this.lenis.limit
    if (max <= 0) return
    const y = this.lenis.scroll
    if (y >= max - 1) this._jump(1)
    else if (y <= 0) this._jump(max - 2)
  }

  _jump(to) {
    this.lenis.scrollTo(to, { immediate: true, force: true })
    this._lastScroll = to
  }

  start() {
    this._lastScroll = this.lenis.scroll
  }

  update(time, dt) {
    this.lenis.raf(time)

    const max = this.lenis.limit || 1
    const y = this.lenis.scroll
    let delta = y - this._lastScroll
    // Un bond de rebouclage n'est pas un déplacement : on l'ignore.
    if (Math.abs(delta) > max * 0.5) delta = 0
    this._lastScroll = y

    const laps = delta / this.pixelsPerLap
    this.progress += laps

    const instant = dt > 0 ? laps / dt : 0
    this.speed += (instant - this.speed) * Math.min(1, dt * 8)

    // La réserve fuit à chaque image, doucement tant qu'on pousse et franchement
    // dès qu'on a lâché ; ce qu'il en reste donne la frénésie.
    this._quiet += dt
    const leak = this._quiet > FRENZY.lull ? FRENZY.fall : FRENZY.decay
    this._impulse *= Math.exp(-dt / leak)
    this.frenzy = Math.min(1, this._impulse / Math.max(1, FRENZY.full))
  }
}
