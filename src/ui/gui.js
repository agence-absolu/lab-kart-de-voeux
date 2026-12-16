import { AUDIO } from '../audio/Speaker.js'
import { ENGINE } from '../audio/Engine.js'
import { GRAIN } from '../core/CelPipeline.js'
import { FRENZY } from '../core/Scroll.js'
import { CRATES } from '../track/Crates.js'
import { BURST } from '../track/Burst.js'

/**
 * Le panneau de réglages du son.
 *
 * Visible en développement, ou sur n'importe quelle mise en ligne en ajoutant
 * `?gui` à l'adresse. lil-GUI est chargé dynamiquement : sans la requête, il
 * ne pèse pas sur le bundle.
 *
 * Le son n'y est pas seul : l'affichage des panneaux s'y coupe aussi, pour
 * juger du circuit sans les écrans, et le flou de vitesse s'y dose — effort
 * demandé, grain, finesse du grain.
 *
 * @param {THREE.AudioListener} listener
 * @param {{group: THREE.Group}} [billboards] les panneaux, à montrer ou cacher
 * @returns {Promise<{setVolume: (value: number) => void}|null>}
 */
export async function buildGui(listener, billboards) {
  if (!import.meta.env.DEV && !new URLSearchParams(location.search).has('gui')) return null

  const { default: GUI } = await import('lil-gui')
  const gui = new GUI({ title: 'Réglages' })

  const settings = {
    pitchMax: AUDIO.pitchMax,
    dopplerLevel: AUDIO.dopplerLevel,
    fadeFrom: AUDIO.fadeFrom,
    engineVolume: ENGINE.volume,
    enginePitchFull: ENGINE.pitchFull,
    enginePitchCurve: ENGINE.pitchCurve,
    enginePitchLag: ENGINE.pitchLag,
    crateLead: CRATES.lead,
    burstSpread: BURST.spread,
    burstLife: BURST.life,
    frenzyFull: FRENZY.full,
    grainAmount: GRAIN.amount,
    grainSize: GRAIN.size,
    volume: listener.getMasterVolume(),
    billboards: billboards?.group.visible ?? true,
    copier: () => copy(gui, settings),
  }

  const panels = gui.addFolder('Panneaux')
  if (billboards) {
    panels.add(settings, 'billboards')
      .name('Afficher les panneaux')
      .onChange((value) => { billboards.group.visible = value })
  }

  panels.add(settings, 'pitchMax', 1, 2, 0.01)
    .name('Hauteur max (×)')
    .onChange((value) => { AUDIO.pitchMax = value })

  panels.add(settings, 'dopplerLevel', 0, 6, 0.1)
    .name('Doppler (× la réalité)')
    .onChange((value) => { AUDIO.dopplerLevel = value })

  panels.add(settings, 'fadeFrom', 1, 50, 1)
    .name('Fondu à partir de (m)')
    .onChange((value) => { AUDIO.fadeFrom = value })

  const crates = gui.addFolder('Caisses')

  // En secondes de trajet : à 36 m/s, une demi-seconde place l'explosion une
  // vingtaine de mètres devant le kart.
  crates.add(settings, 'crateLead', 0, 1.2, 0.05)
    .name('Avance à l’explosion (s)')
    .onChange((value) => { CRATES.lead = value })

  crates.add(settings, 'burstSpread', 0.5, 3, 0.1)
    .name('Ampleur de la gerbe')
    .onChange((value) => { BURST.spread = value })

  crates.add(settings, 'burstLife', 0.4, 2.5, 0.1)
    .name('Durée de la gerbe (s)')
    .onChange((value) => { BURST.life = value })

  const rush = gui.addFolder('Flou de vitesse')

  // Plus la réserve à remplir est grande, plus il faut s'acharner longtemps
  // avant que le tunnel ne se montre.
  rush.add(settings, 'frenzyFull', 1000, 24000, 100)
    .name('Effort demandé')
    .onChange((value) => { FRENZY.full = value })

  rush.add(settings, 'grainAmount', 0, 0.5, 0.01)
    .name('Grain')
    .onChange((value) => { GRAIN.amount = value })

  rush.add(settings, 'grainSize', 1, 6, 1)
    .name('Taille du grain (px)')
    .onChange((value) => { GRAIN.size = value })

  const engine = gui.addFolder('Moteur')
  engine.add(settings, 'engineVolume', 0, 1, 0.01)
    .name('Volume du kart')
    .onChange((value) => { ENGINE.volume = value })

  engine.add(settings, 'enginePitchFull', 1, 3, 0.01)
    .name('Régime max (×)')
    .onChange((value) => { ENGINE.pitchFull = value })

  engine.add(settings, 'enginePitchCurve', 1, 6, 0.1)
    .name('Dureté de la montée')
    .onChange((value) => { ENGINE.pitchCurve = value })

  engine.add(settings, 'enginePitchLag', 0.3, 6, 0.1)
    .name('Inertie du moteur')
    .onChange((value) => { ENGINE.pitchLag = value })

  const volume = gui.add(settings, 'volume', 0, 1, 0.01)
    .name('Volume général')
    .onChange((value) => listener.setMasterVolume(value))

  gui.add(settings, 'copier').name('Copier en JSON')

  return {
    /** Recale l'affichage quand le volume change ailleurs — à l'opt-in du CTA. */
    setVolume(value) {
      settings.volume = value
      volume.updateDisplay()
    },
  }
}

/**
 * Copie les réglages dans le presse-papiers. L'API Clipboard exige un contexte
 * sécurisé : en `http://` sur autre chose que localhost, on se rabat sur la
 * vieille méthode du champ caché.
 */
async function copy(gui, settings) {
  const json = JSON.stringify({
    pitchMax: settings.pitchMax,
    dopplerLevel: settings.dopplerLevel,
    fadeFrom: settings.fadeFrom,
    crateLead: settings.crateLead,
    burstSpread: settings.burstSpread,
    burstLife: settings.burstLife,
    frenzyFull: settings.frenzyFull,
    grainAmount: settings.grainAmount,
    grainSize: settings.grainSize,
    engineVolume: settings.engineVolume,
    enginePitchFull: settings.enginePitchFull,
    enginePitchCurve: settings.enginePitchCurve,
    enginePitchLag: settings.enginePitchLag,
    volume: settings.volume,
  }, null, 2)

  let copied = true
  try {
    await navigator.clipboard.writeText(json)
  } catch {
    const field = document.createElement('textarea')
    field.value = json
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.append(field)
    field.select()
    copied = document.execCommand('copy')
    field.remove()
  }

  if (!copied) console.log(json)
  flash(gui, copied ? 'Copié !' : 'Voir la console')
}

/** Retour visuel sur le titre du panneau, le temps d'un instant. */
function flash(gui, message) {
  const title = gui.$title
  const previous = title.textContent
  title.textContent = message
  setTimeout(() => { title.textContent = previous }, 1200)
}
