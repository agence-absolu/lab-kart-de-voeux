/**
 * Transposition Doppler, à durée constante.
 *
 * Jouer la bande son plus ou moins vite donnerait bien un son plus aigu ou
 * plus grave, mais ce ne serait pas l'effet Doppler : ce serait une lecture
 * accélérée. Le Doppler, lui, ne touche pas au débit — les ondes sont
 * comprimées devant la source et étirées derrière, la fréquence perçue change
 * sans que la durée bouge.
 *
 * On le fait ici au décalage de hauteur par ligne à retard : le signal entre
 * dans un tampon circulaire et deux têtes de lecture le relisent avec un
 * retard qui dérive à la vitesse `1 − ratio`. Une lecture en retard qui se
 * rattrape resserre les ondes (plus aigu), une lecture qui prend du retard les
 * étire (plus grave). Les deux têtes sont en opposition de phase et fenêtrées
 * en Hann — dont les valeurs se complètent exactement à 1 — pour que le saut
 * de l'une soit couvert par l'autre.
 *
 * À `ratio` très proche de 1, les deux têtes ne dérivent plus : leur somme
 * dégénérerait en filtre en peigne. On repasse alors sur une lecture sèche,
 * au retard fixe d'un demi-grain, celui-là même autour duquel les têtes
 * travaillent — la bascule reste donc inaudible.
 */

const GRAIN = 2048     // longueur d'un grain, en échantillons (~46 ms à 44,1 kHz)
const SIZE = 8192      // tampon circulaire, nettement plus grand qu'un grain
const DRY_BELOW = 0.015 // écart de hauteur en deçà duquel on reste sec

function hann(phase) {
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase)
}

class DopplerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: 'ratio',
      defaultValue: 1,
      minValue: 0.25,
      maxValue: 4,
      automationRate: 'k-rate',
    }]
  }

  constructor() {
    super()
    this.buffers = []
    this.write = 0
    this.phase = 0
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length === 0) return true

    const ratio = parameters.ratio[0]
    const drift = (1 - ratio) / GRAIN
    const wet = Math.min(1, Math.abs(1 - ratio) / DRY_BELOW)
    const channels = output.length
    const frames = output[0].length

    while (this.buffers.length < channels) this.buffers.push(new Float32Array(SIZE))

    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        const source = input && input[Math.min(c, input.length - 1)]
        this.buffers[c][this.write] = source ? source[i] : 0
      }

      const first = this.phase
      const second = this.phase >= 0.5 ? this.phase - 0.5 : this.phase + 0.5

      for (let c = 0; c < channels; c++) {
        const shifted = this.read(c, first) * hann(first) + this.read(c, second) * hann(second)
        output[c][i] = wet < 1 ? this.read(c, 0.5) * (1 - wet) + shifted * wet : shifted
      }

      this.write = this.write + 1 === SIZE ? 0 : this.write + 1
      this.phase += drift
      this.phase -= Math.floor(this.phase)
    }

    return true
  }

  /** Lecture interpolée, `phase` grains en arrière de la tête d'écriture. */
  read(channel, phase) {
    let position = this.write - phase * GRAIN
    if (position < 0) position += SIZE
    const index = Math.floor(position)
    const fraction = position - index
    const buffer = this.buffers[channel]
    return buffer[index] * (1 - fraction) + buffer[(index + 1) % SIZE] * fraction
  }
}

registerProcessor('doppler', DopplerProcessor)
