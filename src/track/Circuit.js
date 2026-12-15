import * as THREE from 'three'

export const ROAD_WIDTH = 13
/**
 * Facteur d'agrandissement du tracé. Les coordonnées de `LAYOUT` sont dessinées
 * à l'échelle 1 ; les étirer allonge le tour sans en changer le dessin, ce qui
 * espace d'autant les panneaux qui le bordent.
 */
const SCALE = 1.8
/**
 * Rayon du virage le plus serré du tracé, en mètres. Sert d'étalon : la
 * courbure divisée par ce rayon donne un braquage normalisé, 1 dans l'épingle.
 */
export const TIGHTEST_RADIUS = 25 * SCALE
const KERB_WIDTH = 1.8
const SEGMENTS = 1400        // finesse du ruban
const KERB_PERIOD = 2        // longueur d'un pavé de vibreur, en segments

/**
 * Le tracé, dessiné à la main en vue de dessus : longue ligne droite de
 * départ, enchaînement rapide, épingle, courbe parabolique de retour.
 *
 * Le circuit est de plain-pied : pas de relief, donc pas de tremplin.
 * Coordonnées en mètres environ, dans le plan XZ.
 */
const LAYOUT = [
  [-104, -121], [-38, -118], [94, -124],    // ligne droite des stands
  [198, -100], [212, -46],                  // courbe 1, à droite
  [167, 1], [133, 27],                      // enchaînement rapide
  [118, 110], [99, 157],                    // double droite
  [28, 170], [-5, 130],                     // grande courbe
  [-11, 76], [-66, 36],                     // épingle
  [-151, 45], [-194, 10],
  [-196, -39], [-170, -91],                 // parabolique de retour
]

function controlPoints() {
  return LAYOUT.map(([x, z]) => new THREE.Vector3(x * SCALE, 0, z * SCALE))
}

export class Circuit {
  constructor(gradientMap) {
    this.curve = new THREE.CatmullRomCurve3(controlPoints(), true, 'centripetal', 0.5)
    this.length = this.curve.getLength()
    this.group = new THREE.Group()

    this._frames = this._buildFrames()
    this.outward = this._outwardSign()
    this.group.add(
      this._ground(gradientMap),
      this._ribbon(-ROAD_WIDTH / 2, ROAD_WIDTH / 2, 0.0, '#585e6d', gradientMap, { receive: true }),
      this._kerb(1, gradientMap),
      this._kerb(-1, gradientMap),
      this._line(ROAD_WIDTH / 2 - 1.9, gradientMap),
      this._line(-ROAD_WIDTH / 2 + 1.9, gradientMap),
      this._startLine(gradientMap),
    )
  }

  /**
   * Repères le long du tracé. On ne se sert pas des frames de Frenet de
   * Three.js : elles vrillent sur une boucle fermée. Ici le haut reste le
   * ciel, strictement — le circuit est plat, sans le moindre dévers : incliné,
   * le bord extérieur du bitume passerait sous la prairie et s'y découperait
   * en marches.
   */
  _buildFrames() {
    const up = new THREE.Vector3(0, 1, 0)
    const frames = []

    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS
      const position = this.curve.getPointAt(t)
      const tangent = this.curve.getTangentAt(t)
      // Repère direct : droite = haut ∧ tangente, haut = tangente ∧ droite.
      const right = new THREE.Vector3().crossVectors(up, tangent).normalize()

      // Courbure signée, en 1/m : positive quand le tracé tourne vers la
      // droite. C'est elle qui donne le dévers, l'assiette du kart et l'angle
      // de braquage.
      const next = this.curve.getTangentAt((t + 1 / SEGMENTS) % 1)
      const curvature = next.clone().sub(tangent).dot(right) / (this.length / SEGMENTS)
      const normal = new THREE.Vector3().crossVectors(tangent, right).normalize()

      frames.push({ position, tangent, right, normal, curvature })
    }
    return frames
  }

  /**
   * De quel côté se trouve l'extérieur du circuit : +1 si c'est la direction
   * `right` du repère, -1 sinon.
   *
   * Décidé à la majorité, en comparant chaque repère au centre de gravité du
   * tracé. Une boucle fermée a une orientation constante : le vote tranche
   * d'un coup, sans se laisser piéger par les portions concaves où un test
   * local se tromperait.
   */
  _outwardSign() {
    const centre = new THREE.Vector3()
    for (const f of this._frames) centre.add(f.position)
    centre.divideScalar(this._frames.length)

    let votes = 0
    const away = new THREE.Vector3()
    for (const f of this._frames) {
      votes += Math.sign(f.right.dot(away.copy(f.position).sub(centre)))
    }
    return votes >= 0 ? 1 : -1
  }

  /**
   * Distance d'un point au tracé, mesurée dans le plan du sol.
   *
   * Approchée sur les repères du ruban, pas sur la courbe : ils sont assez
   * serrés pour que l'écart soit sans conséquence, et c'est tout ce qu'il
   * faut pour décider si un arbre tombe sur le bitume.
   */
  distanceTo(point) {
    let best = Infinity
    for (const frame of this._frames) {
      const dx = frame.position.x - point.x
      const dz = frame.position.z - point.z
      const squared = dx * dx + dz * dz
      if (squared < best) best = squared
    }
    return Math.sqrt(best)
  }

  /** Repère interpolé à l'abscisse normalisée t (0 → 1 sur un tour). */
  frameAt(t) {
    const u = ((t % 1) + 1) % 1
    const f = u * SEGMENTS
    const i = Math.floor(f)
    const a = this._frames[i]
    const b = this._frames[(i + 1) % SEGMENTS]
    const k = f - i
    return {
      position: a.position.clone().lerp(b.position, k),
      tangent: a.tangent.clone().lerp(b.tangent, k).normalize(),
      right: a.right.clone().lerp(b.right, k).normalize(),
      normal: a.normal.clone().lerp(b.normal, k).normalize(),
      curvature: THREE.MathUtils.lerp(a.curvature, b.curvature, k),
    }
  }

  /**
   * Un ruban plat posé sur le tracé, de `from` à `to` sur l'axe transversal.
   *
   * La géométrie est dé-indexée : chaque quad porte ses propres sommets. Sans
   * cela, les couleurs des vibreurs s'interpoleraient d'un pavé au suivant et
   * la bordure paraîtrait floue.
   */
  _ribbon(from, to, lift, color, gradientMap, { receive = false, colors = null, decal = false } = {}) {
    const positions = []
    const normals = []
    const vertexColors = colors ? [] : null
    const corner = (i, side) => {
      const f = this._frames[i]
      return f.position.clone()
        .addScaledVector(f.right, side)
        .addScaledVector(f.normal, lift + 0.02)
    }

    for (let i = 0; i < SEGMENTS; i++) {
      const a = corner(i, from)
      const b = corner(i, to)
      const c = corner(i + 1, from)
      const d = corner(i + 1, to)
      const up = this._frames[i].normal

      for (const v of [a, b, c, b, d, c]) {
        positions.push(v.x, v.y, v.z)
        normals.push(up.x, up.y, up.z)
      }
      if (vertexColors) {
        const col = colors(i)
        for (let k = 0; k < 6; k++) vertexColors.push(col.r, col.g, col.b)
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    if (vertexColors) geo.setAttribute('color', new THREE.Float32BufferAttribute(vertexColors, 3))

    const mat = new THREE.MeshToonMaterial({
      color: new THREE.Color(color),
      gradientMap,
      vertexColors: Boolean(vertexColors),
      side: THREE.DoubleSide,
    })

    if (decal) {
      // Décalque collé au bitume : on décale la profondeur plutôt que la
      // géométrie. Une vraie marche créerait une rupture que la passe de
      // contour repasserait en noir, et un décalage trop faible provoquerait
      // du z-fighting.
      mat.polygonOffset = true
      mat.polygonOffsetFactor = -4
      mat.polygonOffsetUnits = -4
    }

    const mesh = new THREE.Mesh(geo, mat)
    mesh.receiveShadow = receive
    mesh.renderOrder = lift > 0 || decal ? 1 : 0
    return mesh
  }

  _kerb(side, gradientMap) {
    const inner = side * (ROAD_WIDTH / 2)
    const outer = side * (ROAD_WIDTH / 2 + KERB_WIDTH)
    const red = new THREE.Color('#e4463c')
    const white = new THREE.Color('#f3f1ea')
    // Le ruban se construit toujours du bord gauche vers le bord droit :
    // sinon la normale s'inverse et le vibreur s'éclaire à l'envers.
    return this._ribbon(Math.min(inner, outer), Math.max(inner, outer), 0.1, '#ffffff', gradientMap, {
      colors: (i) => (Math.floor(i / KERB_PERIOD) % 2 ? red : white),
    })
  }

  /** Ligne de rive, peinte sur le bitume. */
  _line(offset, gradientMap) {
    return this._ribbon(offset - 0.25, offset + 0.25, 0, '#f3f1ea', gradientMap, { decal: true })
  }

  /**
   * Ligne de départ/arrivée : un damier posé à plat en travers de la piste.
   * Les couleurs sont assignées par triangle (géométrie dé-indexée) : sinon
   * elles s'interpoleraient d'une case à l'autre et donneraient un dégradé.
   */
  _startLine(gradientMap) {
    const COLS = 13
    const ROWS = 2
    const DEPTH = 2.6
    const f = this.frameAt(0)

    const geo = new THREE.PlaneGeometry(ROAD_WIDTH, DEPTH, COLS, ROWS)
      .rotateX(-Math.PI / 2)
      .toNonIndexed()

    const pos = geo.attributes.position
    const colors = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i += 3) {
      // Centre du triangle : il désigne sans ambiguïté la case du damier.
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3
      const col = Math.floor((cx + ROAD_WIDTH / 2) / (ROAD_WIDTH / COLS))
      const row = Math.floor((cz + DEPTH / 2) / (DEPTH / ROWS))
      const v = (col + row) % 2 === 0 ? 0.95 : 0.06
      for (let k = 0; k < 3; k++) colors.set([v, v, v], (i + k) * 3)
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    const mesh = new THREE.Mesh(geo, new THREE.MeshToonMaterial({
      vertexColors: true,
      gradientMap,
    }))
    mesh.position.copy(f.position).addScaledVector(f.normal, 0.05)
    mesh.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(f.right, f.normal, f.tangent),
    )
    mesh.renderOrder = 2
    return mesh
  }

  /**
   * Le terrain : un plan unique, juste sous le bitume.
   *
   * Il a d'abord été creusé le long de la piste pour dégager les vibreurs,
   * mais ses facettes dessinaient des marches le long des coutures. Le tracé
   * étant de plain-pied, une simple feuille plate suffit et ne montre rien.
   */
  _ground(gradientMap) {
    const geo = new THREE.PlaneGeometry(2400, 2400)
    geo.rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, new THREE.MeshToonMaterial({ color: '#7f9c54', gradientMap }))
    mesh.position.y = -0.02
    mesh.receiveShadow = true
    return mesh
  }
}
