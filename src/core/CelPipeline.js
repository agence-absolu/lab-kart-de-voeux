import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'

/**
 * Passe de composition du cel-shading.
 *
 * Elle reçoit l'image couleur (déjà en aplats grâce aux MeshToonMaterial) plus
 * une passe normales + profondeur, et en déduit les contours : un opérateur de
 * Sobel sur les normales attrape les arêtes de forme, le même sur la
 * profondeur attrape les silhouettes. Un léger étagement de la luminance
 * finit de donner le rendu « encre et aplats ».
 */
const CelCompositeShader = {
  uniforms: {
    tDiffuse:    { value: null },
    tNormal:     { value: null },
    tDepth:      { value: null },
    uResolution: { value: new THREE.Vector2() },
    uOutline:    { value: new THREE.Color('#141a22') },
    uThickness:  { value: 1.2 },
    uNormalEdge: { value: 0.55 },
    uDepthEdge:  { value: 0.012 },
    uBands:      { value: 0.0 },   // 0 = pas d'étagement supplémentaire
    uEdgeFade:   { value: new THREE.Vector2(0.14, 0.5) },
    uCameraNear: { value: 0.1 },
    uCameraFar:  { value: 1000 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    #include <packing>

    uniform sampler2D tDiffuse;
    uniform sampler2D tNormal;
    uniform sampler2D tDepth;
    uniform vec2  uResolution;
    uniform vec3  uOutline;
    uniform float uThickness;
    uniform float uNormalEdge;
    uniform float uDepthEdge;
    uniform float uBands;
    uniform vec2  uEdgeFade;
    uniform float uCameraNear;
    uniform float uCameraFar;

    varying vec2 vUv;

    float readDepth(vec2 uv) {
      float fragCoordZ = texture2D(tDepth, uv).x;
      float viewZ = perspectiveDepthToViewZ(fragCoordZ, uCameraNear, uCameraFar);
      return viewZToOrthographicDepth(viewZ, uCameraNear, uCameraFar);
    }

    void main() {
      vec2 texel = uThickness / uResolution;
      vec4 color = texture2D(tDiffuse, vUv);

      // Voisinage en croix : suffisant pour un trait d'un pixel et bien moins
      // coûteux qu'un Sobel 3x3 complet.
      vec2 offs[4];
      offs[0] = vec2( texel.x, 0.0);
      offs[1] = vec2(-texel.x, 0.0);
      offs[2] = vec2(0.0,  texel.y);
      offs[3] = vec2(0.0, -texel.y);

      vec3 n0 = texture2D(tNormal, vUv).rgb * 2.0 - 1.0;
      float d0 = readDepth(vUv);

      float normalDiff = 0.0;
      float depthDiff = 0.0;

      for (int i = 0; i < 4; i++) {
        vec2 uv = vUv + offs[i];
        vec3 n = texture2D(tNormal, uv).rgb * 2.0 - 1.0;
        normalDiff += 1.0 - clamp(dot(n0, n), 0.0, 1.0);
        depthDiff += abs(d0 - readDepth(uv));
      }

      // Le seuil de profondeur s'élargit avec la distance : sans cela, le
      // lointain se couvre de traits parasites.
      float depthScale = mix(1.0, 24.0, d0);
      float edge = max(
        smoothstep(uNormalEdge * 0.5, uNormalEdge, normalDiff),
        smoothstep(uDepthEdge * depthScale * 0.5, uDepthEdge * depthScale, depthDiff)
      );

      // Le trait s'efface avec la distance, dans la même plage que la brume :
      // sans cela, la ligne d'horizon reste soulignée de noir en plein
      // brouillard.
      edge *= 1.0 - smoothstep(uEdgeFade.x, uEdgeFade.y, d0);

      vec3 rgb = color.rgb;

      if (uBands > 0.5) {
        float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
        float stepped = floor(lum * uBands + 0.5) / uBands;
        rgb *= lum > 0.001 ? stepped / lum : 1.0;
      }

      gl_FragColor = vec4(mix(rgb, uOutline, edge), color.a);
    }
  `,
}

/**
 * Le flou de bougé de la vitesse : un effet tunnel.
 *
 * L'image est étirée et traînée vers un point de fuite — un point du monde
 * posé un peu devant le kart —, d'autant plus fort qu'on s'en éloigne. Le
 * centre reste donc parfaitement net, et ce sont les pourtours qui filent,
 * comme sur une photo prise au suivi.
 *
 * L'effet vient après le trait, pas avant : le contour du cel-shading se fait
 * emporter avec le décor. Dans l'autre ordre, la passe de Sobel chercherait
 * des arêtes dans une image déjà floue et le trait partirait en lambeaux.
 *
 * La traînée est grenée, et cela sur deux plans : le pas d'échantillonnage est
 * décalé d'un bruit propre à chaque pixel, ce qui fond les dix prises en un
 * flou continu au lieu de dix fantômes, et un grain de pellicule est ajouté
 * par-dessus. Les deux suivent la force de l'effet : la ruée se salit en
 * montant, l'image au repos reste parfaitement propre.
 */
/**
 * Réglages du grain de la ruée, modifiables à chaud depuis le lil-GUI.
 *
 * `size` est la taille d'un grain en pixels d'écran : à 1 c'est un bruit par
 * pixel, qui scintille et que la compression vidéo déteste ; au-delà, le bruit
 * est échantillonné par blocs et prend le gros poivre d'une pellicule.
 */
export const GRAIN = {
  amount: 0.21,
  size: 1,
}

const RushShader = {
  uniforms: {
    tDiffuse:  { value: null },
    uCentre:   { value: new THREE.Vector2(0.5, 0.5) },
    uStrength: { value: 0 },
    uAspect:   { value: 1 },
    uTime:     { value: 0 },
    uGrain:      { value: 0 },
    uGrainScale: { value: 1 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2  uCentre;
    uniform float uStrength;
    uniform float uAspect;
    uniform float uTime;
    uniform float uGrain;
    uniform float uGrainScale;

    varying vec2 vUv;

    /** Nombre d'échantillons de la traînée. */
    const int TAPS = 10;
    /** Longueur de la traînée, en fraction de la distance au point de fuite. */
    const float TRAIL = 0.26;
    /** Étirement des pourtours vers l'extérieur : la déformation du tunnel. */
    const float STRETCH = 0.085;

    /** Bruit blanc, un nombre entre 0 et 1 par point. */
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      // L'écart au point de fuite est mesuré dans un repère carré : sans
      // cela, le tunnel serait un ovale sur un écran large.
      vec2 away = vUv - uCentre;
      float radius = length(away * vec2(uAspect, 1.0));

      // Rien au point de fuite, tout sur les bords. Le kart est au centre de
      // l'image : c'est lui qui doit rester lisible.
      float falloff = smoothstep(0.1, 0.9, radius);
      float amount = uStrength * falloff;

      // Les pourtours sont d'abord poussés vers l'extérieur, puis traînés
      // vers le centre : l'image se creuse en entonnoir.
      vec2 origin = uCentre + away * (1.0 + STRETCH * amount);

      // Deux bruits indépendants, retirés à chaque image : l'un décale les
      // prises, l'autre grène le résultat.
      float jitter = hash(gl_FragCoord.xy + uTime * 61.0);
      float speck  = hash(floor(gl_FragCoord.xy / uGrainScale) - uTime * 43.0);

      vec3 sum = vec3(0.0);
      for (int i = 0; i < TAPS; i++) {
        // Le pas est décalé d'un bruit propre au pixel : avec dix prises
        // seulement, un pas régulier laisserait dix copies fantômes bien
        // lisibles le long de la traînée. Décalées d'un pixel à l'autre, elles
        // se fondent en un flou continu — le bruit sert ici de finesse.
        float k = (float(i) + jitter) / float(TAPS);
        sum += texture2D(tDiffuse, origin - away * amount * TRAIL * k).rgb;
      }

      // Puis le grain proprement dit : une pellicule qui monte avec la ruée et
      // avec l'éloignement au point de fuite, comme la traînée. Au centre,
      // l'image reste franche.
      vec3 colour = sum / float(TAPS);
      colour += (speck - 0.5) * uGrain * amount;

      gl_FragColor = vec4(colour, 1.0);
    }
  `,
}

export class CelPipeline {
  constructor(renderer, scene, camera) {
    this.renderer = renderer
    this.scene = scene
    this.camera = camera

    const size = renderer.getSize(new THREE.Vector2())
    const dpr = renderer.getPixelRatio()

    this.normalTarget = new THREE.WebGLRenderTarget(size.x * dpr, size.y * dpr, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.UnsignedByteType,
    })
    this.normalTarget.depthTexture = new THREE.DepthTexture(size.x * dpr, size.y * dpr)
    this.normalTarget.depthTexture.type = THREE.UnsignedIntType

    this.normalMaterial = new THREE.MeshNormalMaterial()

    this.composer = new EffectComposer(renderer)
    this.composer.addPass(new RenderPass(scene, camera))

    this.celPass = new ShaderPass(CelCompositeShader)
    this.celPass.uniforms.tNormal.value = this.normalTarget.texture
    this.celPass.uniforms.tDepth.value = this.normalTarget.depthTexture
    this.celPass.uniforms.uCameraNear.value = camera.near
    this.celPass.uniforms.uCameraFar.value = camera.far
    this.composer.addPass(this.celPass)

    // Éteinte tant qu'on ne roule pas vite : une passe plein écran de moins à
    // payer sur tout le reste de la balade, et sur le splash.
    this.rushPass = new ShaderPass(RushShader)
    this.rushPass.enabled = false
    this.composer.addPass(this.rushPass)

    this.composer.addPass(new OutputPass())

    this.setSize(size.x, size.y)
  }

  setSize(width, height) {
    const dpr = this.renderer.getPixelRatio()
    this.composer.setSize(width, height)
    this.composer.setPixelRatio(dpr)
    this.normalTarget.setSize(width * dpr, height * dpr)
    this.celPass.uniforms.uResolution.value.set(width * dpr, height * dpr)
    this.rushPass.uniforms.uAspect.value = width / height
  }

  /**
   * Règle le flou de bougé.
   *
   * @param {number} strength 0 pour une image nette, 1 pour le tunnel plein
   * @param {THREE.Vector2} [centre] point de fuite, en coordonnées d'image
   */
  setRush(strength, centre) {
    this.rushPass.enabled = strength > 0.002
    if (!this.rushPass.enabled) return
    this.rushPass.uniforms.uStrength.value = strength
    this.rushPass.uniforms.uGrain.value = GRAIN.amount
    this.rushPass.uniforms.uGrainScale.value = Math.max(1, GRAIN.size)
    if (centre) this.rushPass.uniforms.uCentre.value.copy(centre)
  }

  /** Fait avancer le grain de la ruée. `time` en secondes. */
  setTime(time) {
    this.rushPass.uniforms.uTime.value = time
  }

  render() {
    // 1. normales + profondeur dans leur cible, fond neutre pour que le ciel
    //    ne génère pas de contour sur ses bords.
    const prevBackground = this.scene.background
    // Certains objets — le dôme de ciel, le bandeau de vœux — ne doivent pas
    // produire de contour.
    const hidden = []
    // Les matériaux sont échangés un à un plutôt que couverts par un
    // `overrideMaterial` global : un objet peut avoir besoin de sa propre
    // version de la passe normales. Les sprites du décor, par exemple, sont
    // des quads percés d'un seuil d'opacité — sous le matériau commun, ils ne
    // rendraient que leurs rectangles, et le trait suivrait le quad au lieu
    // de suivre l'arbre.
    const swapped = []
    this.scene.traverse((n) => {
      if (n.visible && n.userData.skipNormals) { n.visible = false; hidden.push(n); return }
      if (!n.isMesh) return
      swapped.push([n, n.material])
      n.material = n.userData.normalMaterial ?? this.normalMaterial
    })

    this.scene.background = null
    this.renderer.setRenderTarget(this.normalTarget)
    this.renderer.clear()
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    this.scene.background = prevBackground
    for (const [node, material] of swapped) node.material = material
    for (const n of hidden) n.visible = true

    // 2. image couleur + composition du trait.
    this.composer.render()
  }

  dispose() {
    this.normalTarget.dispose()
    this.normalMaterial.dispose()
    this.composer.dispose()
  }
}
