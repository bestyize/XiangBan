/* RealWorldBuilder's chicken egg, with a longitudinal cut for the cooking preview. */
function createEggView(setupCanvas, shellButton, drawCutaway) {
  'use strict';

  const surface = document.createElement('canvas');
  const viewTools = shellButton.parentElement;
  const setupWrap = setupCanvas.parentElement;
  const homeYaw = -0.69;
  const homePitch = 0.19;
  let yaw = homeYaw, pitch = homePitch;
  let renderer, scene, camera, egg, cover, section, white, yolk;
  let target, style, started = false;
  let amount = 0, lightX = 0, lightY = 0;
  let whole = false, lost = false, frame = 0, drag = null;
  const cooking = { value: 0 };

  function redraw() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function paint() {
    frame = 0;
    if (!target) return;
    if (style !== 'realistic' || !egg || lost) {
      if (surface.isConnected) surface.replaceWith(target);
      viewTools.hidden = true;
      drawCutaway(target, amount, lightX, lightY);
      return;
    }
    viewTools.hidden = target !== setupCanvas;
    shellButton.textContent = whole ? '看切面' : '看整蛋';

    if (!surface.isConnected) {
      surface.className = target.className + ' egg-model';
      surface.setAttribute('aria-label', target.getAttribute('aria-label') + '。拖动或按方向键旋转，Home 键复位。');
      target.replaceWith(surface);
    }

    const width = surface.clientWidth, height = surface.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (surface.width !== Math.floor(width * ratio) || surface.height !== Math.floor(height * ratio)) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    camera.right = camera.top * width / height;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();

    cooking.value = Math.round(amount * 4) / 400;
    const whiteSet = THREE.MathUtils.smoothstep(cooking.value, 0.03, 0.51);
    // Lift the cooked white into the filmic highlight range while keeping its directional shading.
    white.color.setRGB(
      0.55 + 0.45 * whiteSet,
      0.46 + 0.40 * whiteSet,
      0.30 + 0.36 * whiteSet
    ).multiplyScalar(1 + 1.4 * whiteSet);
    white.opacity = 0.52 + 0.48 * whiteSet;
    white.roughness = 0.16 + 0.36 * whiteSet;
    yolk.scale.z = 0.43 - 0.29 * THREE.MathUtils.smoothstep(cooking.value, 0.35, 1);
    cover.visible = whole;
    section.visible = !whole;
    egg.rotation.set(pitch, yaw, whole ? -0.20 : 1.25, 'YXZ');
    renderer.render(scene, camera);
  }

  // Both the pigment and the roughness set from the outside of the yolk inward.
  function cookYolk(material) {
    material.onBeforeCompile = shader => {
      shader.uniforms.doneness = cooking;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 yolkPoint;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          yolkPoint = position.xy / vec2(0.0163, 0.01487);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 yolkPoint;
          uniform float doneness;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float radius = min(length(yolkPoint), 1.0);
          float front = 0.90 - 0.50 * radius;
          float setYolk = smoothstep(front - 0.075, front + 0.075, doneness);
          vec2 cell = floor(yolkPoint * 78.0);
          float grain = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 liquid = diffuseColor.rgb * vec3(0.92, 0.55, 0.54);
          vec3 cooked = mix(vec3(0.90, 0.41, 0.046), vec3(1.0, 0.66, 0.20),
                            smoothstep(0.55, 1.0, doneness));
          diffuseColor.rgb = mix(liquid, cooked * (0.95 + 0.10 * grain), setYolk);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.20, 0.84, setYolk);`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // Window reflection on the still-liquid surface, fixed in camera space.
          vec3 reflection = reflect(-geometry.viewDir, normal);
          vec2 pane = (reflection.xy - vec2(-0.75, 0.32)) / vec2(0.14, 0.29);
          float windowLight = (1.0 - smoothstep(0.62, 1.12, length(pane))) * step(0.0, reflection.z);
          reflectedLight.indirectSpecular += vec3(0.95, 0.87, 0.74) * windowLight * (1.0 - setYolk);`);
    };
  }

  async function initialize() {
    if (!window.THREE?.GLTFLoader) return;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: surface, alpha: true, antialias: true, powerPreference: 'low-power' });
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.setClearColor(0, 0);
      scene = new THREE.Scene();
      camera = new THREE.OrthographicCamera(-1, 1, 0.034, -0.034, 0.01, 0.4);
      camera.position.z = 0.15;
      scene.add(new THREE.HemisphereLight(0xfaf5ef, 0xb09f92, 0.53));
      const windowLight = new THREE.DirectionalLight(0xfffaf4, 0.88);
      windowLight.position.set(-4, 3, 2.8);
      const fill = new THREE.DirectionalLight(0xf0f5ff, 0.23);
      fill.position.set(3, 1, 1);
      scene.add(windowLight, fill);
    } catch (error) {
      console.warn('3D 鸡蛋暂不可用', error);
      return;
    }
    try {
      // The plaza player resolves package-relative fetch requests inside the ZIP.
      const response = await fetch('models/chicken-egg.glb');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      const { scene: model } = await new Promise((resolve, reject) => {
        new THREE.GLTFLoader().parse(bytes, 'models/', resolve, reject);
      });
      cover = model.getObjectByName('ShellCover');
      const albumen = model.getObjectByName('Albumen');
      yolk = model.getObjectByName('Yolk');
      section = new THREE.Group();
      section.add(albumen, yolk, model.getObjectByName('CutRim'));
      model.add(section);
      white = albumen.material;
      white.transparent = true;
      white.depthWrite = false;
      cookYolk(yolk.material);
      scene.add(model);
      egg = model;
      redraw();
    } catch (error) {
      renderer.dispose();
      console.warn('鸡蛋模型载入失败', error);
    }
  }

  surface.tabIndex = 0;
  surface.setAttribute('role', 'img');
  surface.title = '拖动旋转，方向键微调，Home 键复位';
  surface.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    drag = null;
    redraw();
  });
  surface.addEventListener('webglcontextrestored', () => {
    lost = false;
    redraw();
  });
  if (window.ResizeObserver) new ResizeObserver(redraw).observe(surface);
  window.addEventListener('resize', redraw);

  function home() {
    yaw = whole ? 0.05 : homeYaw;
    pitch = homePitch;
  }

  function turn(dx, dy) {
    yaw += dx;
    pitch = Math.max(-1.1, Math.min(1.1, pitch + dy));
    redraw();
  }
  surface.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  surface.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const scale = Math.PI / surface.clientWidth;
    turn((event.clientX - drag.x) * scale, (event.clientY - drag.y) * scale);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  surface.addEventListener('lostpointercapture', () => { drag = null; });
  surface.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': turn(-0.15, 0); break;
      case 'ArrowRight': turn(0.15, 0); break;
      case 'ArrowUp': turn(0, -0.15); break;
      case 'ArrowDown': turn(0, 0.15); break;
      case 'Home': home(); redraw(); break;
      default: return;
    }
    event.preventDefault();
  });
  shellButton.addEventListener('click', () => {
    whole = !whole;
    home();
    redraw();
  });

  function setStyle(value) {
    if (style === value) return;
    style = value;
    setupWrap.dataset.eggStyle = value;
    drag = null;
    if (value === 'realistic' && !started) {
      started = true;
      initialize();
    }
    redraw();
  }

  function showEgg(canvas, value, lx = 0, ly = 0) {
    const changedCanvas = canvas !== target;
    const changedModelStep = Math.round(value * 4) !== Math.round(amount * 4);
    if (changedCanvas) {
      if (canvas.closest('.screen[hidden]')) return;
      if (surface.isConnected) surface.replaceWith(target);
      target = canvas;
      whole = false;
      home();
      drag = null;
    } else if (whole && changedModelStep) {
      whole = false;
      home();
    }
    amount = value;
    lightX = lx;
    lightY = ly;
    // The 2D cutaway uses fractional progress and responds to light movement alone.
    if (changedCanvas || changedModelStep || style !== 'realistic' || !egg || lost) redraw();
  }

  return { showEgg, setStyle };
}
