import * as THREE from 'three'

const DISTANCE = 13.8      // recul derrière le kart, en mètres
const HEIGHT = 6.3
const LOOK_AHEAD = 0.012   // point visé, en fraction de tour (~14 m devant)
const TURN_DAMPING = 2.0   // vitesse à laquelle la caméra prend le virage
const AIM_DAMPING = 1.8

/**
 * Caméra de poursuite.
 *
 * Elle ne suit pas le tracé au point près : elle se tient toujours à
 * `DISTANCE` derrière le kart, le long d'une **direction amortie**. C'est ce
 * qui lui évite de se cogner dans les virages — elle y entre en souplesse,
 * avec un temps de retard — tout en gardant un écart au kart rigoureusement
 * constant, puisque la direction est toujours unitaire : amortir une position
 * dans l'espace, au contraire, ferait décrocher la caméra dès qu'on défile
 * vite.
 *
 * La visée suit la même règle : c'est la *direction* du regard qui est
 * amortie, pas le point regardé, qui lui filerait à l'horizon à grande vitesse.
 */
export class ChaseCamera {
  constructor(camera, circuit) {
    this.camera = camera
    this.circuit = circuit
    this.direction = new THREE.Vector3(0, 0, 1)
    this.aim = new THREE.Vector3(0, 0, 1)
    this.target = new THREE.Vector3()
    this._ahead = new THREE.Vector3()
    this._wanted = new THREE.Vector3()
    this.initialised = false
  }

  update(t, frame, dt) {
    const ahead = this.circuit.frameAt(t + LOOK_AHEAD)
    this._ahead.copy(ahead.position).addScaledVector(ahead.normal, 1.4)

    if (this.initialised) {
      this.direction.lerp(frame.tangent, 1 - Math.exp(-TURN_DAMPING * dt)).normalize()
    } else {
      this.direction.copy(frame.tangent)
    }

    this.camera.position.copy(frame.position)
      .addScaledVector(this.direction, -DISTANCE)
      .addScaledVector(frame.normal, HEIGHT)

    const wanted = this._wanted.copy(this._ahead).sub(this.camera.position).normalize()
    if (this.initialised) {
      this.aim.lerp(wanted, 1 - Math.exp(-AIM_DAMPING * dt)).normalize()
    } else {
      this.aim.copy(wanted)
      this.initialised = true
    }

    this.target.copy(this.camera.position).addScaledVector(this.aim, 20)
    this.camera.up.copy(frame.normal)
    this.camera.lookAt(this.target)
  }
}
