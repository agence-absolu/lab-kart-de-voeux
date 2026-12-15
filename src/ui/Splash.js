import * as THREE from 'three'
import { CelPipeline } from '../core/CelPipeline.js'
import { SKY } from '../core/Stage.js'

/**
 * Écran d'accueil : le kart apparaît en fondu dès qu'il est chargé et tourne
 * sur lui-même, dans le même rendu cel-shadé que le circuit.
 */
export class Splash {
  constructor(kartModel) {
    this.root = document.querySelector('.splash')
    this.canvas = this.root.querySelector('.splash__canvas')
    this.cta = this.root.querySelector('.cta')
    this.optin = this.root.querySelector('.optin input')

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))

    this.scene = new THREE.Scene()
    // Nuit bleue LMWR, comme le fond du splash : le kart s'y détache sans
    // que le raccord avec la page se voie.
    this.scene.background = new THREE.Color('#0d1150')

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100)
    // Le cadrage est posé dans resize() : il dépend du format de l'écran.

    const key = new THREE.DirectionalLight(0xfff4de, 2.6)
    key.position.set(4, 6, 5)
    // Contre-jour corail : l'accent de la charte, repris sur l'arête du kart.
    const rim = new THREE.DirectionalLight(0xff535e, 1.4)
    rim.position.set(-5, 2, -4)
    this.scene.add(key, rim, new THREE.HemisphereLight(SKY, 0x151a4a, 1.2))

    this.pivot = new THREE.Group()
    this.pivot.add(kartModel)
    this.scene.add(this.pivot)

    this.pipeline = new CelPipeline(this.renderer, this.scene, this.camera)
    this.resize()
    this._onResize = () => this.resize()
    addEventListener('resize', this._onResize)

    this.alive = true
    this.spin = 0
  }

  /** Le modèle est prêt : on dévoile la scène et on arme le CTA. */
  reveal() {
    this.root.dataset.state = 'ready'
    this.cta.disabled = false
  }

  onLaunch(callback) {
    this.cta.addEventListener('click', () => {
      if (this.cta.disabled) return
      callback({ sound: this.optin.checked })
      this.root.dataset.state = 'leaving'
      setTimeout(() => {
        this.root.dataset.state = 'gone'
        this.dispose()
      }, 900)
    })
  }

  update(dt) {
    if (!this.alive) return
    this.spin += dt * 0.5
    this.pivot.rotation.y = this.spin
    // Un léger roulis d'exposition, pour que le volume se lise.
    this.pivot.rotation.z = Math.sin(this.spin * 0.8) * 0.05
    this.pivot.position.y = Math.sin(this.spin * 1.2) * 0.07
    this.pipeline.render()
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()

    // Le kart occupe le haut de l'image, le texte le bas. Le bloc de texte
    // est haut — logotype, sur-titre, titre sur plusieurs lignes : le kart se
    // tient donc franchement au-dessus, sinon il passe derrière la signature.
    // En portrait on recule pour qu'il tienne dans la largeur.
    // Distance minimale pour que les 4,6 m de large du kart en rotation
    // tiennent dans le cadre (demi-angle de 17,5° à fov 35).
    const BASE = 10.5
    const distance = Math.max(BASE, 4.6 / (0.63 * this.camera.aspect))
    const k = distance / BASE
    this.camera.position.set(0, 2.4 * k, distance)
    this.camera.lookAt(0, -1.5 * k, 0)
    this.pipeline.setSize(w, h)
  }

  dispose() {
    this.alive = false
    removeEventListener('resize', this._onResize)
    this.pipeline.dispose()
    this.renderer.dispose()
  }
}
