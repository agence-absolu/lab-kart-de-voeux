import './style.css'
import * as THREE from 'three'
import { Stage } from './core/Stage.js'
import { Scroll } from './core/Scroll.js'
import { ChaseCamera } from './core/ChaseCamera.js'
import { Circuit, TIGHTEST_RADIUS } from './track/Circuit.js'
import { billboardAt, loadBillboards } from './track/Billboards.js'
import { Crates } from './track/Crates.js'
import { Decor } from './track/Decor.js'
import { Kart, loadKart } from './kart/Kart.js'
import { GEAR_COUNT, loadGear } from './kart/gear.js'
import { loadEngine } from './audio/Engine.js'
import { Splash } from './ui/Splash.js'
import { buildGui } from './ui/gui.js'

/**
 * Vitesse considérée comme « plein régime », en mètres par seconde. Exprimée
 * ainsi, elle ne bouge pas si on agrandit le tracé.
 */
const FULL_SPEED = 36
/**
 * Plafond à 60 images par seconde. Sur un écran à 120 Hz, une image sur deux
 * est sautée : la balade n'y gagnerait rien et le post-process coûte cher.
 *
 * Le seuil est celui de 72 images par seconde, et non de 60 : il faut qu'il
 * tombe franchement entre deux cadences d'écran. À 60 Hz tout juste, la
 * moindre image arrivant une demi-milliseconde trop tôt était refusée, la
 * suivante ne venait qu'à 33 ms, et on retombait net à 30 Hz. À 13,9 ms, un
 * 60 Hz passe en entier même s'il tremble, et un 120 Hz saute toujours une
 * image sur deux.
 */
const FRAME_MS = 1000 / 72
/**
 * Avance de la première caisse sur le panneau qu'elle suit, en fraction de
 * tour : de quoi voir le panneau passer avant que la caisse n'apparaisse.
 */
const CRATE_LEAD = 0.02

const app = {
  mode: 'loading',      // loading → splash → ride
  stage: null,
  circuit: null,
  kart: null,
  chase: null,
  scroll: null,
  splash: null,
  billboards: null,
  crates: null,
  decor: null,
  engine: null,
  gui: null,
  // Choix de l'opt-in du splash : il commande le volume général.
  sound: false,
  // Livrée en cours du kart, parmi les trois couleurs de la charte.
  livery: null,
  // Rang du prochain équipement à piocher dans le catalogue. Revenu à zéro
  // quand la panoplie complète est retirée, pour que le tour recommence.
  gear: 0,
  // Numéro de la panoplie en cours : il change à chaque dépouillement, et
  // permet d'abandonner un équipement dont le chargement arrive trop tard.
  cycle: 0,
  hud: document.querySelector('.hud'),
  hudValue: document.querySelector('.hud__lap b'),
  last: 0,
  fps: null,
}

boot()

async function boot() {
  app.stage = new Stage(document.querySelector('canvas.scene'))
  app.circuit = new Circuit(app.stage.gradientMap)
  app.stage.scene.add(app.circuit.group)

  // La première caisse n'arrive qu'une fois le deuxième panneau dépassé : le
  // temps de comprendre le circuit avant qu'il ne distribue quoi que ce soit.
  app.crates = new Crates(app.circuit, app.stage.gradientMap, 6, billboardAt(1) + CRATE_LEAD)
  app.stage.scene.add(app.crates.group)

  app.decor = new Decor(app.circuit, app.stage.scene.fog)
  app.stage.scene.add(app.decor.mesh)

  app.scroll = new Scroll(document.querySelector('.scroll-track'), app.circuit.length)
  app.scroll.lenis.stop()          // la balade ne commence qu'au clic sur le CTA

  app.chase = new ChaseCamera(app.stage.camera, app.circuit)

  requestAnimationFrame(tick)

  const [model, billboards, engine] = await Promise.all([
    loadKart(app.stage.gradientMap),
    loadBillboards(app.circuit, app.stage.gradientMap, app.stage.listener),
    loadEngine(app.stage.listener),
  ])
  app.billboards = billboards
  app.engine = engine
  app.stage.scene.add(billboards.group)
  app.gui = await buildGui(app.stage.listener, billboards)
  app.kart = new Kart(model)
  app.stage.scene.add(app.kart.object)

  // Le splash montre le même kart, sur son propre rendu.
  app.splash = new Splash(model.clone(true))
  app.splash.onLaunch(launch)
  app.splash.reveal()
  app.mode = 'splash'

  // Première pose, pour que la scène soit déjà juste derrière le splash.
  place(0, 0)
}

function launch({ sound }) {
  app.mode = 'ride'
  app.sound = sound
  // Le clic est le geste qui autorise enfin le son et la lecture des vidéos.
  app.stage.listener.context.resume()
  app.stage.listener.setMasterVolume(sound ? 1 : 0)
  app.gui?.setVolume(sound ? 1 : 0)
  app.billboards.start()
  app.engine?.start()
  // Le bandeau tourne depuis le chargement : on le recale pour que le
  // message commence juste après le départ.
  app.stage.greeting.cue(app.stage.camera)
  app.scroll.lenis.start()
  app.scroll.start()
  app.hud.classList.add('is-visible')
}

function tick(time) {
  requestAnimationFrame(tick)
  if (time - app.last < FRAME_MS) return

  const dt = Math.min(0.05, (time - app.last) / 1000 || 0)
  app.last = time
  app.fps?.(time)

  if (app.splash?.alive) app.splash.update(dt)
  if (app.mode === 'loading') return

  app.scroll.update(time, dt)

  const speed = Math.min(1.4, (Math.abs(app.scroll.speed) * app.circuit.length) / FULL_SPEED)
  place(app.scroll.progress, speed, dt)
  app.engine?.update(dt, Math.min(1, speed))

  if (app.mode === 'ride') {
    updateHud(speed)
    app.stage.render(time / 1000)
  }
}

/** Pose le kart et la caméra à l'abscisse `t` du circuit. */
function place(t, speed, dt = 0.016) {
  if (!app.kart) return
  const frame = app.circuit.frameAt(t)
  // Braquage normalisé : 1 dans le virage le plus serré du tracé.
  const steer = THREE.MathUtils.clamp(frame.curvature * TIGHTEST_RADIUS, -1, 1)

  app.kart.update(frame, steer, dt, Math.min(1, speed))
  // Chaque caisse porte la couleur qu'elle donne : elle n'a qu'à la passer.
  // La direction et la vitesse lui servent à sauter un peu avant le contact,
  // pour que l'explosion se joue devant le kart et non dans son dos.
  const taken = app.crates?.update(
    app.kart.object.position, dt, frame.tangent, speed * FULL_SPEED,
  )
  if (taken) collect(taken)
  app.chase.update(t, frame, dt)
  app.billboards?.update(frame.position, dt, speed)
  // Le point de fuite se lit sur la caméra : à régler après elle. Et c'est
  // l'acharnement au scroll qui le commande, pas l'allure : voir `Scroll`.
  app.stage.rush(frame, app.scroll.frenzy, dt)
  app.stage.followWithSun(frame.position)
}

/**
 * Le butin d'une caisse : la livrée qu'elle affichait, et l'équipement
 * suivant du catalogue.
 *
 * La panoplie se monte pièce par pièce, et se démonte d'un coup : une fois le
 * catalogue épuisé, la caisse suivante dépouille le kart au lieu de lui
 * donner quelque chose. La pioche ne reprend qu'ensuite, du premier objet —
 * un nouvel équipement n'est attribué que lorsque tous les précédents ont été
 * retirés.
 *
 * Le bond est déclenché tout de suite, le modèle est monté dès qu'il arrive —
 * il ne faut pas attendre un chargement pour que le ramassage se voie. Le
 * rang est pris avant l'attente : deux caisses rapprochées piochent bien deux
 * objets différents, et jamais deux fois le même.
 */
async function collect(livery) {
  app.kart.setLivery((app.livery = livery))
  app.kart.hop()

  if (app.gear >= GEAR_COUNT) {
    app.gear = 0
    app.cycle++
    app.kart.strip()
    return
  }
  const cycle = app.cycle
  const gear = await loadGear(app.gear++, app.stage.gradientMap)
  // Le kart a pu être dépouillé pendant le chargement : cet objet-là
  // appartient à la panoplie précédente, il ne se monte plus.
  if (gear && cycle === app.cycle) app.kart.equip(gear)
}

function updateHud(speed) {
  const lap = ((app.scroll.progress % 1) + 1) % 1
  app.hudValue.textContent = Math.round(lap * 100)
  app.hud.classList.toggle('is-rolling', speed > 0.05)
}

if (import.meta.env.DEV) {
  window.__app = app
  app.fps = buildFpsMeter()
}

/**
 * Compteur d'images par seconde, en développement seulement. Il renvoie la
 * fonction à appeler une fois par image rendue.
 */
function buildFpsMeter() {
  const el = document.createElement('div')
  el.className = 'fps'
  document.body.append(el)

  let frames = 0
  let since = 0
  return (time) => {
    frames++
    if (time - since < 500) return
    el.textContent = `${Math.round((frames * 1000) / (time - since))} fps`
    frames = 0
    since = time
  }
}
