import * as THREE from 'three'

/**
 * Le ciel : un dôme peint, sans aucune géométrie de nuage.
 *
 * Le dégradé passe du bleu au zénith à une brume pâle à l'horizon, avec un
 * renforcement exponentiel dans les derniers degrés — c'est ce qui donne le
 * banc de brouillard dans lequel le circuit se perd. La couleur de brume est
 * aussi celle du `fog` de la scène : le terrain s'y fond sans raccord.
 *
 * Les nuages sont tracés dans le fragment shader, par seuillage d'un bruit
 * fractal en deux paliers francs — un corps clair, une ombre — pour rester
 * dans le même langage d'aplats que le reste du rendu.
 */
const SkyShader = {
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform vec3  uZenith;
    uniform vec3  uHorizon;
    uniform vec3  uHaze;
    uniform vec3  uCloud;
    uniform vec3  uCloudShade;
    uniform float uTime;
    uniform float uCover;

    varying vec3 vDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y);
    }

    float fbm(vec2 p) {
      float sum = 0.0;
      float amp = 0.5;
      for (int i = 0; i < 5; i++) {
        sum += noise(p) * amp;
        p = p * 2.03 + vec2(13.7, 7.1);
        amp *= 0.5;
      }
      return sum;
    }

    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y, 0.0, 1.0);

      vec3 sky = mix(uHorizon, uZenith, pow(h, 0.45));
      // Brume d'horizon : elle n'occupe que les premiers degrés au-dessus du sol.
      sky = mix(sky, uHaze, exp(-h * 9.0));

      // Projection sur un plan d'altitude : les nuages s'écrasent vers l'horizon.
      vec2 uv = d.xz / max(d.y, 0.05) * 0.26 + vec2(uTime * 0.008, uTime * 0.003);
      float n = fbm(uv);

      // Ils s'arrêtent franchement au-dessus de la brume : écrasés contre
      // l'horizon, le bruit s'y réduirait à un moirage de rectangles.
      float density = (n - (1.0 - uCover)) * smoothstep(0.07, 0.38, d.y);

      vec3 col = sky;
      col = mix(col, uCloudShade, step(0.0, density));
      col = mix(col, uCloud, step(0.05, density));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
}

export class Sky {
  constructor({ zenith, horizon, haze, cover = 0.52 }) {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uZenith:     { value: new THREE.Color(zenith) },
        uHorizon:    { value: new THREE.Color(horizon) },
        uHaze:       { value: new THREE.Color(haze) },
        uCloud:      { value: new THREE.Color('#ffffff') },
        uCloudShade: { value: new THREE.Color('#cbdbe9') },
        uTime:       { value: 0 },
        uCover:      { value: cover },
      },
      vertexShader: SkyShader.vertexShader,
      fragmentShader: SkyShader.fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(760, 48, 24), this.material)
    this.mesh.renderOrder = -1
    // Le dôme ne participe pas à la passe normales : sinon la ligne d'horizon
    // se verrait soulignée d'un trait, en plein dans la brume.
    this.mesh.userData.skipNormals = true
    this.mesh.frustumCulled = false
  }

  /** Le dôme suit la caméra : on ne doit jamais pouvoir en atteindre le bord. */
  update(time, camera) {
    this.material.uniforms.uTime.value = time
    this.mesh.position.set(camera.position.x, 0, camera.position.z)
  }
}
