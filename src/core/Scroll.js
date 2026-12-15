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
    this._lastScroll = 0
    this._max = 1

    this.lenis.on('scroll', () => this._wrap())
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
  }
}
