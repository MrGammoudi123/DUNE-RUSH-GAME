import * as THREE from "three";
import { AudioSystem } from "../audio/audio";
import { CameraRig, CAMERA_MODES } from "../camera/camera";
import { LIVERIES, PHYSICS, QUALITY, RIVALS, SURFACES, type Quality } from "../config";
import { FixedStepper } from "../core/stepper";
import { InputManager } from "../input/input";
import { RaceSim, type Mode, type Racer } from "../race/sim";
import { disposeCar, makeCar, poseWheel, type CarVisual } from "../rendering/carModel";
import { Particles, TyreTracks } from "../rendering/effects";
import { buildEnvironment, makeSky, type Environment } from "../rendering/environment";
import { Pipeline } from "../rendering/post";
import { shared, SUN_COLOR, SUN_DIR } from "../rendering/shared";
import { buildTerrain, terrainMaterial } from "../rendering/terrain";
import { rockSet, sandSet } from "../rendering/textures";
import { Water } from "../rendering/water";
import { loadGhost, loadRecords, loadSettings, saveGhost, saveRecords, saveSettings, type Records, type Settings } from "../storage/storage";
import { CHECKPOINTS, getTrack, SECTOR_NAMES, Track, WATER_LEVEL } from "../track/track";
import { clamp, damp, formatTime, lerp, mod } from "../utils/math";

export type GameState = "loading" | "menu" | "intro" | "countdown" | "racing" | "paused" | "finished" | "replay" | "results" | "error";

export interface Row { position: number; name: string; number: number; color: number; isPlayer: boolean; time: string; gap: string; laps: string[]; best: string; overtakes: number; eliminated: boolean; running: boolean }

export interface Snapshot {
  state: GameState;
  mode: Mode;
  progress: number;
  status: string;
  speed: number; gear: string; rpm: number; nitro: number; boosting: boolean;
  position: number; total: number; lap: number; laps: number;
  lapTime: string; bestLap: string; lastLap: string;
  wrongWay: boolean; drift: number; slipstream: number; countdown: string; caption: string;
  toast: string; toastId: number; elimination: number; inDanger: boolean; eliminated: boolean; spectating: string;
  delta: number | null; sectors: string[]; checkpoint: string; lapInvalid: boolean; sector: string;
  results: Row[]; stats: { drift: number; bestDrift: number; overtakes: number; record: string; resets: number; difficulty: string };
  quality: string; diag: string[] | null; frames: number[];
  settings: Settings; records: Records; contextLost: boolean;
}

interface CarState { visual: CarVisual; lastMarks: THREE.Vector3[]; marking: boolean[]; acc: number[] }

const WHITE = new THREE.Color(1, 0.95, 0.85);
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 16));
const REC_HZ = 20, REC_STRIDE = 14, REC_MAX = 20 * REC_HZ;

export class Game {
  settings = loadSettings();
  records = loadRecords();
  audio = new AudioSystem();
  input: InputManager;
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, 4200);
  private rig!: CameraRig;
  private pipeline!: Pipeline;
  private sun = new THREE.DirectionalLight(SUN_COLOR, 3.1);
  private track!: Track;
  private env!: Environment;
  private water!: Water;
  private sky!: THREE.Mesh;
  private dust!: Particles;
  private sparks!: Particles;
  private tracks!: TyreTracks;
  private ghostCar: CarVisual | null = null;
  private carCache = new Map<string, { look: string; visual: CarVisual }>();
  private ghostModel: CarVisual | null = null;
  private ghostMaterial: THREE.MeshBasicMaterial | null = null;
  private cars: CarState[] = [];
  sim!: RaceSim;
  private stepper = new FixedStepper(PHYSICS.step);
  state: GameState = "loading";
  private pausedFrom: GameState = "racing";
  private stateTime = 0;
  private raf = 0;
  private last = 0;
  private uiClock = 0;
  private listeners = new Set<(s: Snapshot) => void>();
  private minimap: HTMLCanvasElement | null = null;
  private mapBase: HTMLCanvasElement | null = null;
  private status = "Starting engines";
  private progress = 0;
  private caption = "";
  private toast = "";
  private toastId = 0;
  private toastTime = 0;
  private frames: number[] = [];
  private fpsWindow: number[] = [];
  private scale = 1;
  private quality: Quality = "high";
  private record: number[][] = [];
  private recClock = 0;
  private replayTime = 0;
  private finishClock = 0;
  diagnostics = false;
  private debugLines = new THREE.Group();
  private aiMarkers: THREE.Mesh[] = [];
  view: "main" | "garage" = "main";
  garageAngle = 0.7;
  private spectate = false;
  private contextLost = false;
  private disposed = false;
  /** Test hook: stop the animation loop and render only on demand. */
  manual = false;
  private cleanup: (() => void)[] = [];
  private raceRecordText = "";
  private lastWarn = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.input = new InputManager(() => this.settings);
    this.input.onAction = (a) => this.action(a);
  }

  /* ------------------------------------------------ loading ------------------------------------------------ */
  async init() {
    const step = async (p: number, status: string) => {
      this.progress = p;
      this.status = status;
      this.emit();
      await nextFrame();
    };
    try {
      await step(0.04, "Creating WebGL 2 renderer");
      const test = document.createElement("canvas").getContext("webgl2");
      if (!test) throw new Error("This game needs WebGL 2. Try an up-to-date browser with hardware acceleration enabled.");
      test.getExtension("WEBGL_lose_context")?.loseContext();
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance", stencil: false });
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.info.autoReset = false;
      try {
        await (document as Document & { fonts: FontFaceSet }).fonts.load("italic 900 40px 'Barlow Condensed'");
      } catch { /* fallback font */ }
      await step(0.12, "Surveying The Red Mirage");
      this.track = getTrack();
      await step(0.3, "Grinding sand and sandstone textures");
      const sand = sandSet();
      await step(0.42, "Weathering canyon rock");
      const rock = rockSet();
      await step(0.55, "Shaping terrain");
      this.scene.add(buildTerrain(this.track, terrainMaterial({ sand, rock })));
      await step(0.68, "Raising the outpost, canyon and oasis");
      const density = QUALITY[this.resolveQuality()].props;
      this.env = buildEnvironment(this.track, rock, density);
      this.scene.add(this.env.group);
      this.water = new Water(this.track);
      this.scene.add(this.water.mesh);
      await step(0.8, "Lighting the golden hour");
      this.setupLights();
      this.dust = new Particles(2200, false);
      this.sparks = new Particles(300, true);
      this.tracks = new TyreTracks();
      this.scene.add(this.dust.points, this.sparks.points, this.tracks.mesh);
      this.rig = new CameraRig(this.camera, this.track);
      this.pipeline = new Pipeline(this.renderer);
      this.applySettings();
      await step(0.86, "Assembling six buggies");
      this.newSim("quick", true);
      this.buildDebug();
      await step(0.93, "Compiling shaders");
      this.resize();
      this.rig.orbit(this.pose(this.sim.player), 0.6, 9, 2.6, 50);
      this.renderer.compile(this.scene, this.camera);
      await step(0.98, "First light");
      this.renderFrame();
      this.listen();
      this.setState("menu");
      this.progress = 1;
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.loop);
      this.emit();
    } catch (e) {
      this.status = e instanceof Error ? e.message : String(e);
      this.setState("error");
      console.error(e);
      this.emit();
    }
  }

  private setupLights() {
    this.sky = makeSky();
    this.scene.add(this.sky);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const s = makeSky();
    s.scale.setScalar(50);
    envScene.add(s);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight(0x9fbbe6, 0x9a5c34, 0.95));
    this.sun.position.copy(SUN_DIR).multiplyScalar(150);
    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -55;
    cam.right = cam.top = 55;
    cam.near = 20;
    cam.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
  }

  private listen() {
    const on = (t: EventTarget, type: string, fn: (e: Event) => void) => {
      t.addEventListener(type, fn);
      this.cleanup.push(() => t.removeEventListener(type, fn));
    };
    on(window, "resize", () => this.resize());
    on(window, "orientationchange", () => { this.input.release(); setTimeout(() => this.resize(), 200); });
    on(document, "visibilitychange", () => {
      if (document.hidden) {
        this.pause();
        this.audio.suspend();
        this.input.release();
      } else {
        this.audio.resume();
        this.last = performance.now();
      }
    });
    on(window, "pointerdown", () => this.audio.unlock());
    on(window, "keydown", (e) => {
      this.audio.unlock();
      if ((e as KeyboardEvent).code === "F3" || (e as KeyboardEvent).code === "Backquote") {
        e.preventDefault();
        this.diagnostics = !this.diagnostics;
        this.debugLines.visible = this.diagnostics;
      }
    });
    on(this.canvas, "webglcontextlost", (e) => { e.preventDefault(); this.contextLost = true; this.pause(); this.emit(); });
    on(this.canvas, "webglcontextrestored", () => {
      this.contextLost = false;
      this.setupEnvironmentAfterRestore();
      this.emit();
    });
  }

  private setupEnvironmentAfterRestore() {
    this.pipeline.configure(QUALITY[this.quality]);
    this.resize();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const s = makeSky();
    s.scale.setScalar(50);
    envScene.add(s);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    pmrem.dispose();
  }

  /* ------------------------------------------------ settings ------------------------------------------------ */
  private resolveQuality(): Quality {
    if (this.settings.quality !== "auto") return this.settings.quality;
    const mobile = matchMedia("(pointer: coarse)").matches;
    const cores = navigator.hardwareConcurrency ?? 4;
    if (mobile) return cores >= 8 ? "medium" : "low";
    return cores <= 2 ? "medium" : "high";
  }

  applySettings(patch: Partial<Settings> = {}) {
    const before = this.settings;
    this.settings = { ...before, ...patch };
    saveSettings(this.settings);
    this.audio.setVolumes(this.settings);
    if (this.pipeline && (!this.pipeline.preset || "quality" in patch)) this.setQuality(this.resolveQuality());
    if (this.rig) this.rig.mode = this.settings.camera;
    if (this.sim && ("livery" in patch || "color" in patch || "number" in patch) && this.state === "menu") this.newSim("quick", true);
    this.emit();
  }

  private setQuality(q: Quality) {
    this.quality = q;
    this.scale = 1;
    const p = QUALITY[q];
    this.pipeline.configure(p);
    this.sun.castShadow = p.shadow > 0;
    if (p.shadow && this.sun.shadow.mapSize.x !== p.shadow) {
      this.sun.shadow.mapSize.setScalar(p.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.water.setResolution(p.reflection);
    this.dust.budget = p.particles;
    this.dust.clear();
    this.resize();
  }

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality].pixelRatio) * this.scale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.pipeline.setSize(size.x, size.y);
    this.dust.setScale((size.y / 2) * 1.6);
    this.sparks.setScale((size.y / 2) * 1.6);
  }

  /* ------------------------------------------------ race flow ------------------------------------------------ */
  private newSim(mode: Mode, menu = false) {
    const livery = LIVERIES[this.settings.livery] ?? LIVERIES[0];
    this.sim = new RaceSim({
      mode: menu ? "quick" : mode, laps: this.settings.laps, difficulty: this.settings.difficulty,
      seed: menu ? 4 : Math.floor(Math.random() * 100000),
      playerColor: this.settings.color ?? livery.color, playerAccent: livery.accent, playerNumber: this.settings.number,
    });
    if (mode === "timetrial") this.sim.bestGhost = loadGhost();
    if (mode === "free" && !menu) this.sim.player.v.place(8, 0);
    if (mode === "free" && !menu) this.sim.player.dist = 8;
    this.cars.forEach((c) => this.scene.remove(c.visual.root, c.visual.shadow));
    this.cars = this.sim.racers.map((r) => {
      const visual = this.carFor(r);
      this.scene.add(visual.root, visual.shadow);
      return { visual, lastMarks: Array.from({ length: 4 }, () => new THREE.Vector3()), marking: [false, false, false, false], acc: [0, 0, 0, 0, 0] };
    });
    if (this.ghostCar) { this.scene.remove(this.ghostCar.root); this.ghostCar = null; }
    if (mode === "timetrial" && !menu) {
      this.ghostCar = this.ghostModel ??= makeCar(0x9fe8ff, 0x9fe8ff, 0, 0);
      const ghostMat = this.ghostMaterial ??= new THREE.MeshBasicMaterial({ color: 0x8fdcff, transparent: true, opacity: 0.22, depthWrite: false });
      this.ghostCar.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.material = ghostMat; o.castShadow = false; } });
      this.ghostCar.flames.forEach((f) => (f.visible = false));
      this.ghostCar.root.visible = false;
      this.scene.add(this.ghostCar.root);
    }
    this.tracks.clear();
    this.dust.clear();
    this.sparks.clear();
    this.record = [];
    this.stepper.reset();
    this.syncCars(1, 0);
  }

  private carFor(r: Racer) {
    const variant = r.isPlayer ? 1 : RIVALS.findIndex((p) => p.name === r.name) + (r.name === "VIPER" ? 2 : 0);
    // one model per driver; the player's is rebuilt (and the old one freed) when the garage changes
    const look = `${r.color}-${r.accent}-${r.number}`;
    let entry = this.carCache.get(r.name);
    if (!entry || entry.look !== look) {
      if (entry) disposeCar(entry.visual);
      this.carCache.set(r.name, (entry = { look, visual: makeCar(r.color, r.accent, r.number, variant) }));
    }
    return entry.visual;
  }

  start(mode: Mode) {
    this.audio.unlock();
    this.view = "main";
    this.newSim(mode);
    this.spectate = false;
    this.raceRecordText = "";
    this.toast = "";
    this.finishClock = 0;
    this.input.release();
    this.rig.mode = this.settings.camera;
    this.rig.snap();
    if (mode === "free") {
      this.setState("racing");
      this.say("Free drive — explore, drift, jump. R resets.");
    } else this.setState(this.settings.reducedMotion ? "countdown" : "intro");
  }

  skipIntro() {
    if (this.state === "intro") {
      this.rig.snap();
      this.setState("countdown");
    }
  }

  pause() {
    if (this.state === "racing" || this.state === "countdown" || this.state === "intro") {
      this.pausedFrom = this.state;
      this.setState("paused");
      this.input.release();
    }
  }
  resume() {
    if (this.state !== "paused") return;
    this.last = performance.now();
    this.setState(this.pausedFrom);
  }
  restart() { this.start(this.sim.options.mode); }
  toMenu() {
    this.newSim("quick", true);
    this.view = "main";
    this.setState("menu");
  }
  spectateRace() {
    this.spectate = true;
    this.setState("racing");
  }
  startReplay() {
    if (this.record.length < 10) return;
    this.replayTime = Math.max(0, this.record.length / REC_HZ - 14);
    this.rig.snap();
    this.setState("replay");
  }
  endReplay() {
    this.setState("results");
    this.rig.snap();
  }
  showResults() {
    this.setState("results");
  }

  private setState(s: GameState) {
    this.state = s;
    this.stateTime = 0;
    this.caption = "";
    this.emit();
  }

  private action(a: "camera" | "reset" | "pause" | "mute" | "any") {
    if (a === "any") {
      if (this.state === "intro" && this.stateTime > 0.4) this.skipIntro();
      return;
    }
    if (a === "mute") this.applySettings({ muted: !this.settings.muted });
    if (a === "pause") {
      if (this.state === "paused") this.resume();
      else if (this.state === "replay") this.endReplay();
      else this.pause();
    }
    if (this.state !== "racing") return;
    if (a === "camera") {
      this.applySettings({ camera: (this.settings.camera + 1) % CAMERA_MODES.length });
      this.say(`Camera: ${CAMERA_MODES[this.settings.camera]}`);
    }
    if (a === "reset" && !this.spectate) this.sim.reset(this.sim.player.id);
  }

  touchAction(a: "camera" | "reset" | "pause") { this.action(a); }

  private say(text: string, seconds = 1.8) {
    this.toast = text;
    this.toastId++;
    this.toastTime = seconds;
  }

  /* ------------------------------------------------ main loop ------------------------------------------------ */
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.manual) return;
    const raw = (now - this.last) / 1000;
    this.last = now;
    if (this.contextLost || document.hidden) return;
    const dt = clamp(raw, 0, 0.1);
    this.frames.push(raw * 1000);
    if (this.frames.length > 120) this.frames.shift();
    this.adapt(raw);
    this.tick(dt);
    this.renderFrame();
  };

  /** Advance game logic (also used by automated tests to fast-forward). */
  tick(dt: number) {
    this.stateTime += dt;
    const st = this.state;
    if (st !== "paused") shared.uTime.value += dt;
    this.toastTime -= dt;
    if (this.toastTime <= 0) this.toast = "";
    let alpha = 1;
    const simulating = st === "countdown" || st === "racing" || st === "finished" || (st === "results" && this.sim.options.mode !== "free");
    if (simulating) {
      const player = this.sim.player;
      if (st === "racing" && !this.spectate) this.input.read(this.sim.playerControls, dt, player.v.forwardSpeed);
      else if (st === "countdown") {
        this.input.read(this.sim.playerControls, dt, 0);
      }
      alpha = this.stepper.advance(dt, (h) => {
        this.sim.step(h);
        this.handleEvents();
        this.recordStep(h);
      });
      if (st === "countdown" && this.sim.state !== "countdown") this.setState("racing");
    } else this.input.pollMenuPad();

    if (st === "intro" && this.stateTime >= 13) this.skipIntro();
    if (st === "finished") {
      this.finishClock += dt;
      const eliminatedOut = this.sim.player.eliminated && this.sim.state !== "finished";
      if (this.finishClock > 4.5 && !eliminatedOut) this.setState("results");
    }
    if (st === "replay") {
      this.replayTime += dt * (this.replayTime > this.record.length / REC_HZ - 4 ? 0.45 : 1);
      if (this.replayTime >= this.record.length / REC_HZ - 0.06) this.endReplay();
    }
    if (st !== "paused") {
      if (this.state === "replay") this.poseReplay();
      else this.syncCars(alpha, dt);
      this.dust.update(dt);
      this.sparks.update(dt);
      this.tracks.flush();
      this.env.update(shared.uTime.value);
    }
    if (st === "racing" && this.sim.options.mode === "elimination" && this.sim.state === "racing") {
      const left = Math.ceil(this.sim.nextElimination - this.sim.time);
      const p = this.sim.player;
      const alive = this.sim.racers.filter((r) => !r.eliminated).length;
      if (left !== this.lastWarn && left <= 5 && left > 0 && p.position === alive && !p.eliminated) this.audio.play("beep");
      this.lastWarn = left;
    }
    this.updateCamera(st === "paused" ? 0 : dt);
    this.updateLamps();
    this.updateAudio();
    this.uiClock += dt;
    if (this.uiClock > 0.06) {
      this.uiClock = 0;
      this.emit();
      this.drawMinimap();
    }
  }

  private handleEvents() {
    const sim = this.sim;
    const player = sim.player;
    for (const e of sim.events) {
      const mine = e.car === player.id;
      switch (e.type) {
        case "beep": this.audio.play("beep"); break;
        case "go": this.audio.play("go"); break;
        case "shift": if (mine) this.audio.play("shift"); break;
        case "impact": {
          const p = e.point;
          if (mine) { this.audio.play("impact", e.value); this.rig.bump(e.value * 0.8); }
          if (p) for (let i = 0; i < 16; i++) this.sparks.emit(p.x, p.y + 0.2, p.z, (Math.random() - 0.5) * 9, Math.random() * 5, (Math.random() - 0.5) * 9, new THREE.Color(1, 0.55, 0.12), 0.14, -0.08, 1, 0.25 + Math.random() * 0.35, 14, 0.5);
          break;
        }
        case "land": {
          const v = sim.racers[e.car].v;
          if (mine) { this.audio.play("land", e.value); this.rig.bump(Math.min(0.7, e.value * 0.5)); }
          if (e.value > 0.35) for (let i = 0; i < 22; i++) {
            const a = (i / 22) * Math.PI * 2;
            this.dust.emit(v.pos.x + Math.cos(a), v.pos.y - 0.7, v.pos.z + Math.sin(a) * 1.8, Math.cos(a) * 5, 1.2 + Math.random(), Math.sin(a) * 5, new THREE.Color(0xd9a66c), 1, 3, 0.55, 1.1);
          }
          break;
        }
        case "overtake": if (mine) { this.audio.play("overtake"); this.say(`Overtake! P${e.value}`); } break;
        case "cleanland": if (mine) this.say("Clean landing  +NITRO"); break;
        case "checkpoint": if (mine) this.audio.play("checkpoint"); break;
        case "lap":
          if (mine) {
            this.audio.play("checkpoint");
            if (sim.options.mode === "quick" && player.lap === sim.laps - 1) this.say("FINAL LAP", 2.6);
            else this.say(`Lap ${formatTime(e.value)}`, 2.6);
            if (!this.records.bestLap || (player.bestLap < this.records.bestLap && sim.options.mode !== "free")) {
              if (isFinite(player.bestLap)) {
                this.records = { ...this.records, bestLap: player.bestLap };
                this.raceRecordText = "New lap record!";
                saveRecords(this.records);
              }
            }
          }
          break;
        case "record": if (sim.bestGhost) { saveGhost(sim.bestGhost); this.say("NEW PERSONAL BEST — ghost saved", 3); } break;
        case "reset": if (mine) this.say("Vehicle reset — 1.5 s penalty"); break;
        case "eliminated": {
          const r = sim.racers[e.car];
          this.audio.play("warn");
          this.say(mine ? "YOU HAVE BEEN ELIMINATED" : `${r.name} eliminated`, 2.8);
          if (mine && this.state === "racing") { this.finishClock = 0; this.setState("finished"); }
          break;
        }
        case "finish":
          if (mine) {
            this.audio.play("finish");
            const key = `${sim.options.mode}-${sim.options.laps}-${sim.options.difficulty}`;
            if (sim.options.mode === "quick") {
              const best = this.records.bestRace?.[key];
              if (!best || e.value < best) {
                this.records = { ...this.records, bestRace: { ...this.records.bestRace, [key]: e.value } };
                this.raceRecordText = "New race record!";
              }
            }
            if (player.position === 1) this.records = { ...this.records, wins: (this.records.wins ?? 0) + 1 };
            saveRecords(this.records);
          }
          if (sim.state === "finished" && (mine || sim.options.mode === "elimination") && (this.state === "racing" || this.state === "finished")) {
            this.finishClock = 0;
            this.setState("finished");
          }
          break;
      }
    }
    sim.events.length = 0;
  }

  private recordStep(h: number) {
    if (this.sim.state === "countdown" || this.finishClock > 2.5 || this.state === "results") return;
    this.recClock += h;
    if (this.recClock < 1 / REC_HZ) return;
    this.recClock -= 1 / REC_HZ;
    const f: number[] = [];
    for (const r of this.sim.racers) {
      const v = r.v;
      f.push(v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w, v.steerAngle, ...v.wheels.map((w) => w.compression), v.wheels[0].spin, v.boosting ? 1 : 0);
    }
    this.record.push(f);
    if (this.record.length > REC_MAX) this.record.shift();
  }

  /* ------------------------------------------------ visuals ------------------------------------------------ */
  private pose(r: Racer) {
    const c = this.cars[r.id].visual.root;
    return { pos: c.position, quat: c.quaternion, vel: r.v.vel };
  }

  private normalTmp = new THREE.Vector3();
  private placeShadow(car: CarVisual) {
    const p = car.root.position;
    const h = this.track.height(p.x, p.z);
    this.track.normal(p.x, p.z, this.normalTmp);
    car.shadow.position.set(p.x, h + 0.05, p.z);
    const yaw = new THREE.Euler().setFromQuaternion(car.root.quaternion, "YXZ").y;
    car.shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.normalTmp).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
    car.shadow.visible = car.root.visible && p.y - h < 3.5;
  }

  private poseReplay() {
    const f = this.replayTime * REC_HZ;
    const i = clamp(Math.floor(f), 0, this.record.length - 2), k = clamp(f - i, 0, 1);
    const a = this.record[i], b = this.record[i + 1];
    if (!a || !b) return;
    this.cars.forEach((c, n) => {
      const o = n * REC_STRIDE, car = c.visual;
      car.root.position.set(lerp(a[o], b[o], k), lerp(a[o + 1], b[o + 1], k), lerp(a[o + 2], b[o + 2], k));
      car.root.quaternion.set(a[o + 3], a[o + 4], a[o + 5], a[o + 6]).slerp(new THREE.Quaternion(b[o + 3], b[o + 4], b[o + 5], b[o + 6]), k);
      for (let w = 0; w < 4; w++) poseWheel(car, w, a[o + 8 + w], a[o + 7], lerp(a[o + 12], b[o + 12], k));
      car.flames.forEach((fl) => (fl.visible = a[o + 13] > 0));
      this.placeShadow(car);
    });
  }

  private syncCars(alpha: number, dt: number) {
    const camPos = this.camera.position;
    const col = new THREE.Color();
    this.sim.racers.forEach((r) => {
      const st = this.cars[r.id];
      const car = st.visual, v = r.v;
      car.root.visible = !r.eliminated;
      car.shadow.visible = !r.eliminated;
      if (r.eliminated) return;
      car.root.position.lerpVectors(v.prevPos, v.pos, alpha);
      car.root.quaternion.slerpQuaternions(v.prevQuat, v.quat, alpha);
      // engine vibration
      if (!this.settings.reducedMotion) car.root.position.y += Math.sin(shared.uTime.value * (40 + v.rpm * 0.012) + r.id) * 0.004 * (v.speed < 8 ? 1 : 0.4);
      for (let i = 0; i < 4; i++) poseWheel(car, i, v.wheels[i].compression, v.steerAngle, v.wheels[i].spin);
      car.steering.rotation.z = -v.steerAngle * 3.2;
      car.engine.rotation.z = (car.engine.rotation.z + dt * v.rpm * 0.006) % (Math.PI * 2);
      car.brake.emissiveIntensity = v.controls.brake > 0.05 || v.controls.handbrake ? 5 : 0.5;
      const far = car.root.position.distanceToSquared(camPos) > 48 * 48;
      car.detail.forEach((d) => (d.visible = !far));
      // accumulated dust dulls the paint
      car.paint.roughness = 1.45 + v.dust * 0.7 - v.wetness * 0.5;
      car.paint.metalness = 0.22 - v.dust * 0.15;
      car.flames.forEach((f) => {
        f.visible = v.boosting;
        f.scale.set(1, 1, 0.8 + Math.random() * 0.7);
      });
      this.placeShadow(car);
      if (dt <= 0 || this.state === "menu" || this.state === "intro") return;

      const speed = v.speed;
      const budget = r.isPlayer ? 1 : far ? 0.25 : 0.6;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quat);
      v.wheels.forEach((w, i) => {
        const surf = w.surface;
        const contact = w.contact;
        // tyre marks
        const marks = w.grounded && (surf === "compact" || surf === "loose" || surf === "wet" || surf === "offroad" || (surf === "rock" && w.slip > 0.3));
        if (marks && speed > 2) {
          if (st.marking[i]) {
            if (st.lastMarks[i].distanceToSquared(contact) > 0.8) {
              this.tracks.add(st.lastMarks[i], contact, right.x, right.z, Math.min(0.72, 0.2 + w.slip * 0.55 + (v.controls.brake > 0.5 ? 0.15 : 0)), (x, z) => this.track.height(x, z));
              st.lastMarks[i].copy(contact);
            }
          } else {
            st.marking[i] = true;
            st.lastMarks[i].copy(contact);
          }
        } else st.marking[i] = false;
        if (!w.grounded || i < 2 && !(surf === "water")) return;
        // wheel spray
        const sd = SURFACES[surf];
        if (surf === "water" && speed > 3) {
          st.acc[i] += dt * Math.min(90, speed * 4) * budget;
          while (st.acc[i] >= 1) {
            st.acc[i]--;
            const side = (w.left ? 1 : -1) * (1.5 + Math.random() * 3);
            this.dust.emit(contact.x, WATER_LEVEL + 0.1, contact.z, v.vel.x * 0.35 + right.x * side, 2 + Math.random() * speed * 0.15, v.vel.z * 0.35 + right.z * side, col.set(0xdcefee), 0.1, 0.25, 0.75, 0.55, 14, 0.2);
          }
          if (Math.random() < dt * 14) this.water.ripple(contact.x, contact.z);
        } else if (speed > 4 || w.slip > 0.2) {
          st.acc[i] += dt * sd.dust * (speed * 1.05 + w.slip * 40) * budget;
          while (st.acc[i] >= 1) {
            st.acc[i]--;
            this.dust.emit(contact.x + (Math.random() - 0.5) * 0.6, contact.y + 0.25, contact.z + (Math.random() - 0.5) * 0.6, v.vel.x * 0.16 + (Math.random() - 0.5) * 2, 0.7 + Math.random() * 1.6, v.vel.z * 0.16 + (Math.random() - 0.5) * 2, col.set(sd.color).lerp(WHITE, 0.22), 1, 3.8 + w.slip * 2, 0.55 + w.slip * 0.3, 1.1 + Math.random() * 1.1, -0.15, 1.4);
          }
        }
      });
      if (v.boosting && Math.random() < dt * 40) {
        const p = new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * 0.4, 0.34, -2.6).applyQuaternion(v.quat).add(v.pos);
        this.sparks.emit(p.x, p.y, p.z, v.vel.x * 0.6, 0.5, v.vel.z * 0.6, col.setRGB(0.25, 0.45, 1), 0.35, -0.2, 0.7, 0.18);
      }
    });
    // ambient blowing sand in Dust Valley and on the dunes
    if (dt > 0) {
      const me = this.focus();
      const sector = this.track.sampleAt(me.v.near.s).sector;
      const rate = sector === 6 ? 40 : sector === 2 ? 14 : this.state === "menu" ? 8 : 4;
      if (Math.random() < dt * rate) {
        const x = this.camera.position.x + (Math.random() - 0.5) * 90, z = this.camera.position.z + (Math.random() - 0.5) * 90;
        this.dust.emit(x, this.track.height(x, z) + 0.4 + Math.random() * 2, z, 7, 0.1, 2.6, col.set(0xe2b47c), 2, 6, sector === 6 ? 0.2 : 0.11, 3, 0, 0.1);
      }
    }
    if (this.ghostCar) {
      const p = this.sim.player;
      const t = this.sim.time - p.lapStart;
      const ok = this.sim.state === "racing" && p.dist >= 0 && this.sim.ghostPose(t, this.ghostCar.root.position, this.ghostCar.root.quaternion);
      this.ghostCar.root.visible = ok;
      if (ok) for (let i = 0; i < 4; i++) poseWheel(this.ghostCar, i, 0.13, 0, t * 40);
    }
  }

  private focus(): Racer {
    const p = this.sim.player;
    if (!p.eliminated) return p;
    return this.sim.classification()[0];
  }

  private updateCamera(dt: number) {
    const r = this.focus();
    const s = this.pose(r);
    const t = this.stateTime;
    const heading = new THREE.Euler().setFromQuaternion(s.quat, "YXZ").y;
    switch (this.state) {
      case "menu": {
        if (this.view === "garage") this.rig.orbit(s, heading + this.garageAngle, 7.2, 2.1, 46, 0.3, this.camera.aspect > 1.2 ? -1.7 : 0);
        else {
          const a = heading + 0.75 + Math.sin(shared.uTime.value * 0.09) * 0.55;
          this.rig.orbit(s, a, 8.6, 2.1 + Math.sin(shared.uTime.value * 0.13) * 0.4, 48, 0.5, this.camera.aspect > 1.9 ? -3.4 : this.camera.aspect > 1.2 ? -2.6 : 0);
        }
        break;
      }
      case "intro":
        if (!this.rig.intro(t, s, (c) => (this.caption = c))) this.skipIntro();
        break;
      case "countdown": {
        const k = clamp(t / 1.2, 0, 1);
        if (k < 1 && !this.settings.reducedMotion) this.rig.orbit(s, heading + lerp(Math.PI * 1.45, Math.PI, k * k * (3 - 2 * k)), lerp(7, 7.6, k), lerp(2.7, 2.9, k), 60, 1);
        else this.rig.drive(dt, s, false, false, this.settings.reducedMotion);
        break;
      }
      case "finished":
        this.rig.orbit(s, heading + 0.6 + t * (this.settings.reducedMotion ? 0.05 : 0.35), 8, 2.2, 52);
        break;
      case "results":
        this.rig.orbit(s, heading + 0.9 + t * 0.08, 10, 3.2, 52, 0.4, this.camera.aspect > 1.2 ? -3.2 : 0);
        break;
      case "replay":
        this.rig.replay(this.replayTime, s, r.v.near.s);
        break;
      case "racing":
        this.rig.drive(dt || 0.016, s, r.v.boosting, this.input.rearHeld, this.settings.reducedMotion);
        break;
    }
    // shadow region follows the action, snapped to texels to prevent shimmering
    const focus = this.state === "intro" ? this.camera.position.clone().add(this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(30)) : s.pos.clone();
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
    const up = new THREE.Vector3().crossVectors(SUN_DIR, right);
    const texel = 110 / (this.sun.shadow.mapSize.x || 1024);
    const snapped = right.clone().multiplyScalar(Math.round(focus.dot(right) / texel) * texel)
      .addScaledVector(up, Math.round(focus.dot(up) / texel) * texel)
      .addScaledVector(SUN_DIR, focus.dot(SUN_DIR));
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(SUN_DIR, 160);
    this.sky.position.copy(this.camera.position);
    // exposure / atmosphere follows the sector
    const sector = this.track.sampleAt(r.v.near.s).sector;
    const dust = this.state === "intro" || this.state === "menu" ? 0.1 : sector === 6 ? 1 : sector === 3 ? 0.4 : sector === 2 ? 0.15 : 0.08;
    const k = damp(1.2, dt);
    this.pipeline.dust += (dust - this.pipeline.dust) * k;
    this.pipeline.exposure += ((sector === 3 ? 1.12 : 0.92) - this.pipeline.exposure) * k;
    this.pipeline.boost += ((this.state === "racing" && r.v.boosting && !this.settings.reducedMotion ? 1 : 0) - this.pipeline.boost) * damp(6, dt);
  }

  private updateLamps() {
    const t = this.sim.time;
    this.env.startLamps.forEach((m, i) => {
      const counting = this.sim.state === "countdown" && this.state !== "menu" && this.state !== "intro";
      const go = this.sim.state === "racing" && t < 2.5 && this.sim.options.mode !== "free";
      m.emissive.set(go ? 0x20ff50 : 0xff1500);
      m.emissiveIntensity = go ? 6 : counting && i < Math.floor((t + 4) * 1.4) ? 6 : 0.05;
    });
  }

  private updateAudio() {
    const r = this.focus(), v = r.v;
    const active = this.state === "racing" || this.state === "countdown" || this.state === "replay" || this.state === "finished" || this.state === "intro";
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const rivals = this.sim.racers
      .filter((o) => o !== r && !o.eliminated)
      .map((o) => {
        const d = o.v.pos.clone().sub(this.camera.position);
        const dist = d.length();
        d.divideScalar(dist || 1);
        const approach = v.vel.dot(d) - o.v.vel.dot(d);
        return { dist, pan: clamp(d.dot(right), -1, 1), rpm: o.v.rpm, doppler: clamp(1 + approach / 340, 0.85, 1.18) };
      })
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);
    if (this.boostWas !== v.boosting) {
      if (v.boosting && this.state === "racing") this.audio.play("nitro");
      this.boostWas = v.boosting;
    }
    const throttle = v.controls.throttle;
    if (this.throttleWas > 0.6 && throttle < 0.1 && v.rpm > 4500 && this.state === "racing") this.audio.play("lift");
    this.throttleWas = throttle;
    const surface = v.wheels[2].surface;
    if (surface === "water" && this.surfaceWas !== "water" && v.speed > 8) this.audio.play("splash", v.speed / 40);
    this.surfaceWas = surface;
    this.audio.update({
      rpm: this.state === "intro" ? 1300 + Math.max(0, Math.sin(this.stateTime * 2.4)) * 1800 : v.rpm, throttle: this.state === "intro" ? 0.15 : throttle, speed: v.speed,
      slip: Math.max(v.wheels[2].slip, v.wheels[3].slip), surface, grounded: v.grounded > 0, boost: v.boosting, canyon: this.track.sampleAt(v.near.s).sector === 3, active, rivals,
    });
  }
  private boostWas = false;
  private throttleWas = 0;
  private surfaceWas = "compact";

  renderFrame() {
    this.renderer.info.reset();
    // localised heat shimmer behind the focused car's exhaust
    const r = this.focus();
    const car = this.cars[r.id].visual.root;
    const p = new THREE.Vector3(0, 0.4, -2.45).applyQuaternion(car.quaternion).add(car.position);
    const dist = p.distanceTo(this.camera.position);
    this.camera.updateMatrixWorld();
    p.project(this.camera);
    const strength = p.z < 1 && dist < 30 ? (0.35 + 0.65 * r.v.controls.throttle + (r.v.boosting ? 0.8 : 0)) * (this.settings.reducedMotion ? 0.3 : 1) : 0;
    this.pipeline.exhaust.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, strength / Math.max(3, dist));
    this.water.renderReflection(this.renderer, this.scene, this.camera, [this.dust.points, this.sparks.points, this.tracks.mesh, this.debugLines]);
    this.pipeline.render(this.scene, this.camera, this.sun);
  }

  private adapt(dt: number) {
    if (this.settings.quality !== "auto" || (this.state !== "racing" && this.state !== "menu")) return;
    this.fpsWindow.push(dt);
    const total = this.fpsWindow.reduce((a, b) => a + b, 0);
    if (total < 3) return;
    const fps = this.fpsWindow.length / total;
    this.fpsWindow = [];
    const target = matchMedia("(pointer: coarse)").matches ? 30 : 55;
    if (fps < target - 7) {
      if (this.scale > 0.62) { this.scale -= 0.13; this.resize(); }
      else if (this.quality !== "low") this.setQuality(this.quality === "ultra" ? "high" : this.quality === "high" ? "medium" : "low");
    } else if (fps > target + 3 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.07);
      this.resize();
    }
  }

  /* ------------------------------------------------ UI feed ------------------------------------------------ */
  subscribe(fn: (s: Snapshot) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  setMinimap(c: HTMLCanvasElement | null) {
    this.minimap = c;
  }

  private mapPoint(x: number, z: number, size: number): [number, number] {
    const t = this.track;
    const span = Math.max(t.nx, t.nz) * t.cell - 250;
    const cx = t.minX + (t.nx * t.cell) / 2, cz = t.minZ + (t.nz * t.cell) / 2;
    // rotated 180° so the start straight reads left-to-right
    return [size / 2 - ((x - cx) / span) * size, size / 2 - ((z - cz) / span) * size];
  }

  private drawMinimap() {
    const c = this.minimap;
    if (!c || !this.track) return;
    const size = c.width;
    const g = c.getContext("2d")!;
    if (!this.mapBase || this.mapBase.width !== size) {
      this.mapBase = document.createElement("canvas");
      this.mapBase.width = this.mapBase.height = size;
      const b = this.mapBase.getContext("2d")!;
      b.lineJoin = "round";
      for (const [w, style] of [[9, "rgba(10,8,6,.75)"], [4, "#efe2c6"]] as const) {
        b.lineWidth = w;
        b.strokeStyle = style;
        b.beginPath();
        this.track.samples.forEach((s, i) => {
          const [x, y] = this.mapPoint(s.x, s.z, size);
          if (i) b.lineTo(x, y);
          else b.moveTo(x, y);
        });
        b.closePath();
        b.stroke();
      }
      const [x, y] = this.mapPoint(this.track.samples[0].x, this.track.samples[0].z, size);
      b.fillStyle = "#ff6a13";
      b.fillRect(x - 2, y - 7, 4, 14);
    }
    g.clearRect(0, 0, size, size);
    g.drawImage(this.mapBase, 0, 0);
    for (const r of [...this.sim.racers].sort((a) => (a.isPlayer ? 1 : -1))) {
      if (r.eliminated) continue;
      const [x, y] = this.mapPoint(r.v.pos.x, r.v.pos.z, size);
      g.beginPath();
      g.arc(x, y, r.isPlayer ? 6.5 : 4.5, 0, 7);
      g.fillStyle = "#" + r.color.toString(16).padStart(6, "0");
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = r.isPlayer ? "#fff" : "#000";
      g.stroke();
    }
  }

  private buildDebug() {
    const t = this.track;
    const line = (pts: THREE.Vector3[], color: number) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }));
    this.debugLines.add(line(t.samples.map((s) => {
      const x = s.x - s.tz * s.line, z = s.z + s.tx * s.line;
      return new THREE.Vector3(x, t.height(x, z) + 0.3, z);
    }), 0x00ffcc));
    for (let k = 0; k < CHECKPOINTS; k++) {
      const s = (k * t.length) / CHECKPOINTS, m = t.sampleAt(s);
      const pts = [-m.hw, m.hw].map((lat) => {
        const p = t.point(s, lat, { x: 0, z: 0 });
        return new THREE.Vector3(p.x, t.height(p.x, p.z) + 0.6, p.z);
      });
      this.debugLines.add(line(pts, 0xffee00));
    }
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.35), new THREE.MeshBasicMaterial({ color: 0xff00ff }));
      this.aiMarkers.push(m);
      this.debugLines.add(m);
    }
    this.debugLines.visible = false;
    this.scene.add(this.debugLines);
  }

  private diag(): string[] | null {
    if (!this.diagnostics) return null;
    const p = this.focus(), v = p.v, info = this.renderer.info;
    this.sim.racers.forEach((r, i) => {
      const m = this.aiMarkers[i];
      m.visible = !!r.ai;
      if (r.ai) m.position.set(r.ai.target.x, this.track.height(r.ai.target.x, r.ai.target.z) + 0.8, r.ai.target.z);
    });
    const sorted = [...this.frames].sort((a, b) => a - b);
    const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
    return [
      `FPS ${(1000 / avg).toFixed(0)}  avg ${avg.toFixed(1)}ms  p95 ${(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(1)}ms`,
      `draws ${info.render.calls}  tris ${(info.render.triangles / 1000).toFixed(0)}k  tex ${info.memory.textures}  geo ${info.memory.geometries}`,
      `tier ${this.quality} ×${this.scale.toFixed(2)}  particles ${this.dust.active}  bodies ${this.sim.racers.filter((r) => !r.eliminated).length}`,
      `speed ${(v.speed * 3.6).toFixed(0)}km/h  slip ${((v.slipAngle * 180) / Math.PI).toFixed(1)}°  air ${v.airTime.toFixed(2)}s`,
      `contacts ${v.wheels.map((w) => (w.grounded ? "■" : "□")).join("")}  travel ${v.wheels.map((w) => w.compression.toFixed(2)).join(" ")}`,
      `progress ${p.dist.toFixed(0)}m  cp ${p.checkpoints % CHECKPOINTS}/${CHECKPOINTS}  surface ${v.wheels[2].surface}`,
    ];
  }

  snapshot(): Snapshot {
    const sim = this.sim;
    const base: Snapshot = {
      state: this.state, mode: "quick", progress: this.progress, status: this.status, speed: 0, gear: "N", rpm: 0, nitro: 0, boosting: false,
      position: 1, total: 6, lap: 1, laps: 3, lapTime: "0:00.000", bestLap: "--:--.---", lastLap: "", wrongWay: false, drift: 0, slipstream: 0, countdown: "",
      caption: this.caption, toast: this.toast, toastId: this.toastId, elimination: -1, inDanger: false, eliminated: false, spectating: "", delta: null, sectors: [], checkpoint: "",
      lapInvalid: false, sector: "", results: [], stats: { drift: 0, bestDrift: 0, overtakes: 0, record: "", resets: 0, difficulty: "" },
      quality: this.quality, diag: null, frames: [], settings: this.settings, records: this.records, contextLost: this.contextLost,
    };
    if (!sim || this.state === "loading" || this.state === "error") return base;
    const p = sim.player, v = p.v, mode = sim.options.mode;
    const leader = sim.classification()[0];
    const step = sim.track.length;
    const rows: Row[] = this.state === "results" || this.state === "finished" ? sim.classification().map((r) => ({
      position: r.position, name: r.name, number: r.number, color: r.color, isPlayer: r.isPlayer,
      time: r.eliminated ? `OUT ${formatTime(r.eliminatedAt)}` : r.finished ? formatTime(r.finishTime) : "racing…",
      gap: r === leader || r.eliminated ? "" : r.finished && leader.finished ? `+${(r.finishTime - leader.finishTime).toFixed(3)}` : `+${Math.max(0, (sim.progressOf(leader) - sim.progressOf(r))).toFixed(0)} m`,
      laps: r.lapTimes.map(formatTime), best: formatTime(Math.min(...r.lapTimes)), overtakes: r.overtakes, eliminated: r.eliminated, running: !r.finished && !r.eliminated,
    })) : [];
    void step;
    const count = sim.state === "countdown" && this.state === "countdown" ? Math.ceil(-sim.time) : 0;
    const elim = mode === "elimination" && sim.state === "racing" ? Math.max(0, sim.nextElimination - sim.time) : -1;
    const alive = sim.racers.filter((r) => !r.eliminated).length;
    return {
      ...base,
      mode,
      speed: Math.round(v.speed * 3.6),
      gear: v.gear < 0 ? "R" : v.speed < 0.5 ? "N" : String(v.gear),
      rpm: v.rpm,
      nitro: v.nitro,
      boosting: v.boosting,
      position: p.position,
      total: sim.racers.length,
      lap: Math.min(p.lap + 1, sim.laps),
      laps: sim.laps,
      lapTime: formatTime(p.finished ? p.lapTimes[p.lapTimes.length - 1] : Math.max(0, sim.time - p.lapStart)),
      bestLap: formatTime(mode === "timetrial" && sim.bestGhost ? sim.bestGhost.lapTime : p.bestLap),
      lastLap: p.lapTimes.length ? formatTime(p.lapTimes[p.lapTimes.length - 1]) : "",
      wrongWay: p.wrongWay > 1 && this.state === "racing",
      drift: v.drifting && v.driftTime > 0.4 ? Math.round(v.driftScore) : 0,
      slipstream: p.slipstream,
      countdown: count > 0 && count <= 3 ? String(count) : this.state === "racing" && sim.time >= 0 && sim.time < 1.2 && mode !== "free" ? "GO!" : "",
      elimination: elim < 0 ? -1 : Math.ceil(elim),
      inDanger: elim >= 0 && p.position === alive,
      eliminated: p.eliminated,
      spectating: this.spectate && p.eliminated ? leader.name : "",
      delta: mode === "timetrial" && !Number.isNaN(sim.delta) ? sim.delta : null,
      sectors: sim.sectorTimes.map((t) => t.toFixed(2)),
      checkpoint: mode === "free" ? "" : `CP ${p.checkpoints % CHECKPOINTS}/${CHECKPOINTS}`,
      lapInvalid: mode === "timetrial" && !p.lapValid,
      sector: SECTOR_NAMES[this.track.sampleAt(v.near.s).sector],
      results: rows,
      stats: { drift: Math.round(p.v.totalDrift), bestDrift: Math.round(Math.max(p.v.bestDrift, 0)), overtakes: p.overtakes, record: this.raceRecordText, resets: p.resets, difficulty: sim.options.difficulty },
      diag: this.diag(),
      frames: this.diagnostics ? [...this.frames] : [],
    };
  }

  private emit() {
    const s = this.snapshot();
    this.listeners.forEach((l) => l(s));
  }

  /** Test hook: fast-forward the game with the AI driving the player. */
  debugAdvance(seconds: number, autopilot = true) {
    const p = this.sim.player;
    if (autopilot && !p.ai && !p.finished) {
      // borrow an AI driver for automated testing
      const donor = new RaceSim({ mode: "quick", laps: 1, difficulty: "pro", seed: 3 }).racers.find((r) => r.ai)!;
      p.ai = donor.ai;
    }
    for (let t = 0; t < seconds; t += 1 / 30) this.tick(1 / 30);
    this.emit();
  }

  /** Test hook: render exactly one frame and report how long it took. */
  debugFrame() {
    const t = performance.now();
    this.tick(1 / 60);
    this.renderFrame();
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the GPU
    this.drawMinimap();
    this.emit();
    return performance.now() - t;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.input.dispose();
    this.audio.dispose();
    this.pipeline?.dispose();
    this.renderer?.dispose();
    this.listeners.clear();
  }

  get rendererInfo() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, programs: i.programs?.length ?? 0 };
  }
  /** Test hook: objects and distinct geometries attached to the scene (a leak would grow these). */
  get sceneCensus() {
    let objects = 0;
    const geometries = new Set<string>();
    this.scene.traverse((o) => {
      objects++;
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) geometries.add(o.geometry.uuid);
    });
    return { objects, geometries: geometries.size };
  }
  /** Test hook: force every attached object onto the GPU so lazy first-time uploads cannot look like leaks. */
  debugUploadAll() {
    const saved: [THREE.Object3D, boolean, boolean][] = [];
    this.scene.traverse((o) => {
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    this.renderFrame();
    saved.forEach(([o, v, f]) => { o.visible = v; o.frustumCulled = f; });
  }
  get playerState() {
    const p = this.sim.player;
    return { speed: p.v.speed * 3.6, dist: p.dist, position: p.position, lap: p.lap, s: p.v.near.s, finished: p.finished };
  }
  /** Test hook: move every car to a point on the circuit for screenshots. */
  debugTeleport(s: number, speed = 25) {
    this.sim.racers.forEach((r, i) => {
      r.v.place(mod(s - i * 6, this.track.length), i % 2 ? 3 : -2);
      const m = this.track.sampleAt(r.v.near.s);
      r.v.vel.set(m.tx * speed, 0, m.tz * speed);
      r.dist = s - i * 6;
      r.checkpoints = Math.max(0, Math.floor(r.dist / (this.track.length / CHECKPOINTS)));
    });
    this.rig.snap();
    this.tracks.clear();
  }
}
