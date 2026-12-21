import type {
  AnimationAction,
  BufferGeometry,
  Material,
  Mesh,
  Object3D,
  WebGLRenderer,
} from 'three';

export type LightPreset = 'Daylight' | 'Lab' | 'Hologram';
export type ViewCommand = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | '+' | '-' | 'Home';

interface StudioEvents {
  readonly action: (clip: number, playing: boolean, held: boolean) => void;
  readonly slow: () => void;
}

const aliases = [
  ['Idle', /idle|wait|stand|rest|breath|taiki/i],
  ['Fight', /fight|attack|strike|punch|kick|battle|impact|atak/i],
  ['Run', /run|sprint|dash/i],
  ['Walk', /walk|stroll/i],
  ['Jump', /jump|leap|hop/i],
  ['KO', /faint|knock|(?:^|[^a-z])ko(?:[^a-z]|$)|death|down/i],
] as const;

export function describeClips(names: readonly string[]) {
  const counts = new Map<string, number>();
  return names.map((name, i) => {
    const action = aliases.find(([, match]) => match.test(name))?.[0];
    const label = action ?? (name || 'Clip ' + (i + 1));
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    return { action, label: count === 1 ? label : label + ' ' + count };
  });
}

export async function loadStudio(
  canvas: HTMLCanvasElement,
  url: string,
  signal: AbortSignal,
  events: StudioEvents,
) {
  const [T, { GLTFLoader }, { DRACOLoader }, { OrbitControls }] = await Promise.all([
    import('three'),
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/controls/OrbitControls.js'),
  ]);
  signal.throwIfAborted();
  const request = await fetch(url, { signal });
  if (!request.ok) throw new Error('Model download failed');
  const bytes = await request.arrayBuffer();
  signal.throwIfAborted();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/draco/');
  const loader = new GLTFLoader().setDRACOLoader(dracoLoader);
  const gltf = await loader.parseAsync(bytes, '').finally(() => dracoLoader.dispose());
  const scene = new T.Scene();
  const model = new T.Group();
  model.add(gltf.scene);
  const turntable = new T.Group();
  turntable.add(model);
  scene.add(turntable);
  const originals = new Map<Mesh, Material | Material[]>();
  const materials = new Set<Material>();
  let renderer: WebGLRenderer | undefined;
  let controls: InstanceType<typeof OrbitControls> | undefined;
  let observer: ResizeObserver | undefined;
  let frame = 0;
  const mixer = new T.AnimationMixer(gltf.scene);
  function dispose() {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    controls?.dispose();
    mixer.stopAllAction();
    mixer.uncacheRoot(gltf.scene);
    const textures = new Set<InstanceType<typeof T.Texture>>();
    const geometries = new Set<InstanceType<typeof T.BufferGeometry>>();
    const skeletons = new Set<InstanceType<typeof T.Skeleton>>();
    for (const [mesh, original] of originals) mesh.material = original;
    scene.traverse((node: Object3D) => {
      if (node instanceof T.Mesh) {
        geometries.add(node.geometry);
        for (const material of [node.material].flat()) materials.add(material);
      }
      if (node instanceof T.SkinnedMesh) skeletons.add(node.skeleton);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const skeleton of skeletons) skeleton.dispose();
    for (const material of materials) {
      for (const value of Object.values(material))
        if (value instanceof T.Texture) textures.add(value);
      material.dispose();
    }
    for (const texture of textures) {
      if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap)
        texture.image.close();
      texture.dispose();
    }
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
  try {
    signal.throwIfAborted();
    const bounds = new T.Box3().setFromObject(model, true);
    const size = bounds.getSize(new T.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(span) || !span) throw new Error('No model geometry');
    const scale = 2 / span;
    const center = bounds.getCenter(new T.Vector3());
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    const radius = (size.length() * scale) / 2;
    const camera = new T.PerspectiveCamera(30, 1, 0.01, 100);
    const display = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer = display;
    display.outputColorSpace = T.SRGBColorSpace;
    display.toneMappingExposure = 1;
    const orbit = new OrbitControls(camera, canvas);
    controls = orbit;
    orbit.enablePan = false;
    orbit.enableZoom = false;
    orbit.target.set(0, (size.y * scale) / 2, 0);
    canvas.style.touchAction = 'pan-y pinch-zoom';
    const tint = getComputedStyle(canvas).getPropertyValue('--type-color').trim() || '#73e9ff';
    const key = new T.DirectionalLight(0xfff1dc, 2.1);
    key.position.set(3, 5, 4);
    const rim = new T.DirectionalLight(tint, 1.3);
    rim.position.set(-3, 2, -3);
    scene.add(new T.HemisphereLight(0xe5f2ff, 0x685a52, 0.95), key, rim);
    const stand = new T.Group();
    scene.add(stand);
    function flat(geometry: BufferGeometry, material: Material, y: number) {
      const mesh = new T.Mesh(geometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      stand.add(mesh);
      return mesh;
    }
    flat(
      new T.CircleGeometry(1.21, 96),
      new T.MeshStandardMaterial({ color: 0x172737, roughness: 1 }),
      -0.03,
    );
    flat(
      new T.CircleGeometry(0.76, 48),
      new T.MeshBasicMaterial({ color: 0x000510, transparent: true, opacity: 0.48 }),
      -0.018,
    ).scale.y = 0.72;
    const light = new T.MeshBasicMaterial({ color: tint, side: T.DoubleSide });
    for (const offset of [0, Math.PI])
      flat(new T.RingGeometry(1.08, 1.112, 64, 1, offset, 2.55), light, -0.01);
    flat(new T.RingGeometry(1.19, 1.205, 96), light, -0.012);
    const wires: Mesh[] = [];
    const translucent = new Map<Mesh, Material | Material[]>();
    function ghost(material: Material) {
      const copy = material.clone();
      copy.transparent = true;
      copy.opacity = 0.28;
      copy.depthWrite = true;
      copy.polygonOffset = true;
      copy.polygonOffsetFactor = 1;
      copy.polygonOffsetUnits = 1;
      materials.add(copy);
      return copy;
    }
    model.traverse((node) => {
      if (node instanceof T.Mesh) originals.set(node, node.material);
    });
    for (const [mesh, material] of originals) {
      const wire = mesh.clone(false);
      wire.material = new T.MeshBasicMaterial({
        color: tint,
        wireframe: true,
        depthTest: true,
        transparent: true,
        opacity: 0.54,
      });
      wire.name = '';
      if (mesh.morphTargetInfluences) wire.morphTargetInfluences = mesh.morphTargetInfluences;
      wire.position.set(0, 0, 0);
      wire.rotation.set(0, 0, 0);
      wire.scale.setScalar(1);
      wire.visible = false;
      wire.renderOrder = 1;
      mesh.add(wire);
      wires.push(wire);
      translucent.set(mesh, Array.isArray(material) ? material.map(ghost) : ghost(material));
    }
    function lighting(preset: LightPreset, wireframe: boolean) {
      key.color.set(preset === 'Daylight' ? 0xfff1dc : 0xffffff);
      key.intensity = preset === 'Lab' ? 2.7 : 2.1;
      for (const [mesh, original] of originals)
        mesh.material = preset === 'Hologram' ? translucent.get(mesh)! : original;
      for (const wire of wires) wire.visible = wireframe || preset === 'Hologram';
      render();
    }

    const clips = describeClips(gltf.animations.map((clip) => clip.name));
    const namedIdle = gltf.animations.findIndex((clip) => /^idle$/i.test(clip.name.trim()));
    const idle = namedIdle >= 0 ? namedIdle : clips.findIndex((clip) => clip.action === 'Idle');
    let selected = Math.max(0, idle);
    let action: AnimationAction | undefined;
    let playing = false;
    let rotating = false;
    let held = false;
    let reduced = false;
    let active = false;
    let then = 0;
    let slow = 0;
    let degraded = false;
    function render() {
      if (active) display.render(scene, camera);
    }
    function select(index: number, play = true) {
      const clip = gltf.animations[index];
      if (!clip) return;
      const kind = clips[index]?.action;
      const once = kind === 'Jump' || kind === 'Fight' || kind === 'KO';
      const next = mixer.clipAction(clip);
      next.reset().setLoop(once ? T.LoopOnce : T.LoopRepeat, once ? 1 : Infinity);
      next.clampWhenFinished = once;
      if (action && action !== next) {
        if (reduced || !play) action.stop();
        else next.crossFadeFrom(action, 0.16, false);
      }
      selected = index;
      held = false;
      playing = play;
      action = next.play();
      mixer.update(0);
      events.action(index, playing, false);
      render();
      schedule();
    }
    mixer.addEventListener('finished', (event) => {
      if (event.action !== action) return;
      if (clips[selected]?.action !== 'KO' && idle >= 0) {
        select(idle);
        return;
      }
      playing = false;
      held = true;
      events.action(selected, false, true);
    });
    function toggle() {
      if (held) {
        select(selected);
        return;
      }
      playing = !playing;
      events.action(selected, playing, false);
      schedule();
    }
    function schedule() {
      cancelAnimationFrame(frame);
      if (active && (playing || rotating)) frame = requestAnimationFrame(advance);
    }
    function advance(now: number) {
      if (!active) return;
      const dt = Math.min((now - then) / 1000, 0.08);
      if (dt >= 1 / 31 && (playing || rotating)) {
        const start = performance.now();
        then = now;
        if (playing) mixer.update(dt);
        if (rotating) {
          turntable.rotation.y += dt * 0.28;
          stand.rotation.y = turntable.rotation.y;
        }
        render();
        slow = performance.now() - start > 16.7 ? slow + 1 : 0;
        if (!degraded && slow >= 8) {
          degraded = true;
          events.slow();
          display.setPixelRatio(1);
        }
      }
      schedule();
    }
    function suspend(visible: boolean, motionOff: boolean) {
      active = visible;
      if (motionOff && !reduced) {
        if (playing) toggle();
        rotating = false;
      }
      reduced = motionOff;
      then = performance.now();
      render();
      schedule();
    }
    function fit() {
      const width = Math.max(1, canvas.clientWidth),
        height = Math.max(1, canvas.clientHeight);
      display.setPixelRatio(
        degraded ? 1 : Math.min(window.devicePixelRatio || 1, width <= 480 ? 1.5 : 2),
      );
      display.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const half = Math.PI / 12;
      const distance =
        (1.12 * radius) / Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect)));
      orbit.minDistance = 0.75 * distance;
      orbit.maxDistance = 1.75 * distance;
      camera.position
        .setFromSphericalCoords(distance, (82 * Math.PI) / 180, (18 * Math.PI) / 180)
        .add(orbit.target);
      orbit.update();
      orbit.saveState();
      render();
    }
    function view(command: ViewCommand) {
      const step = Math.PI / 18;
      if (command === 'Home') {
        turntable.rotation.y = stand.rotation.y = 0;
        orbit.reset();
      }
      if (command === 'ArrowRight' || command === 'ArrowLeft')
        orbit.rotateLeft(command === 'ArrowLeft' ? step : -step);
      if (command === 'ArrowUp' || command === 'ArrowDown')
        orbit.rotateUp(command === 'ArrowUp' ? step : -step);
      if (command === '+' || command === '-')
        camera.position
          .sub(orbit.target)
          .multiplyScalar(command === '+' ? 0.9 : 1.1)
          .add(orbit.target);
      orbit.update();
      render();
    }
    orbit.addEventListener('change', render);
    fit();
    observer = new ResizeObserver(fit);
    observer.observe(canvas);
    signal.addEventListener('abort', dispose, { once: true });
    return {
      clips,
      selected,
      select,
      toggle,
      view,
      lighting,
      suspend,
      rotate(enabled: boolean) {
        rotating = enabled;
        then = performance.now();
        schedule();
      },
      speed(value: number) {
        mixer.timeScale = value;
      },
      expand(open: boolean) {
        orbit.enableZoom = open;
        canvas.style.touchAction = open ? 'none' : 'pan-y pinch-zoom';
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
