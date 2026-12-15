import { AUDIO } from '../audio/Speaker.js'
import { ENGINE } from '../audio/Engine.js'

/**
 * Le panneau de réglages du son.
 *
 * Visible en développement, ou sur n'importe quelle mise en ligne en ajoutant
 * `?gui` à l'adresse. lil-GUI est chargé dynamiquement : sans la requête, il
 * ne pèse pas sur le bundle.
 *
 * Le son n'y est pas seul : l'affichage des panneaux s'y coupe aussi, pour
 * juger du circuit sans les écrans.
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
    fadeFrom: AUDIO.fadeFrom,
    engineVolume: ENGINE.volume,
    enginePitchFull: ENGINE.pitchFull,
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

  panels.add(settings, 'fadeFrom', 1, 50, 1)
    .name('Fondu à partir de (m)')
    .onChange((value) => { AUDIO.fadeFrom = value })

  const engine = gui.addFolder('Moteur')
  engine.add(settings, 'engineVolume', 0, 1, 0.01)
    .name('Volume du kart')
    .onChange((value) => { ENGINE.volume = value })

  engine.add(settings, 'enginePitchFull', 1, 3, 0.01)
    .name('Régime max (×)')
    .onChange((value) => { ENGINE.pitchFull = value })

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
    fadeFrom: settings.fadeFrom,
    engineVolume: settings.engineVolume,
    enginePitchFull: settings.enginePitchFull,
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
