import type { Difficulty, Quality } from "../config";
import type { Ghost } from "../race/sim";

export type Action = "throttle" | "brake" | "left" | "right" | "handbrake" | "nitro" | "camera" | "reset" | "rear" | "pause" | "mute";

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  throttle: ["KeyW", "ArrowUp"], brake: ["KeyS", "ArrowDown"], left: ["KeyA", "ArrowLeft"], right: ["KeyD", "ArrowRight"],
  handbrake: ["Space"], nitro: ["ShiftLeft", "ShiftRight"], camera: ["KeyC"], reset: ["KeyR"], rear: ["KeyV"], pause: ["Escape", "KeyP"], mute: ["KeyM"],
};

export interface Settings {
  quality: Quality | "auto";
  difficulty: Difficulty;
  laps: number;
  master: number; engine: number; effects: number; music: number; muted: boolean;
  reducedMotion: boolean;
  touchSteer: "slider" | "buttons" | "tilt";
  autoAccel: boolean;
  camera: number;
  livery: number;
  color: number | null;
  number: number;
  bindings: Record<Action, string[]>;
}

export interface Records { bestLap?: number; bestRace?: Record<string, number>; wins?: number }

const PREFIX = "dune-rush:v1:";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage unavailable or full: the game continues without persistence */
  }
}

export const loadSettings = (): Settings => {
  const defaults: Settings = {
    quality: "auto", difficulty: "pro", laps: 3, master: 0.8, engine: 0.8, effects: 0.9, music: 0.45, muted: false,
    reducedMotion: typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    touchSteer: "slider", autoAccel: false, camera: 0, livery: 0, color: null, number: 21, bindings: DEFAULT_BINDINGS,
  };
  const saved = read<Partial<Settings>>("settings", {});
  return { ...defaults, ...saved, bindings: { ...DEFAULT_BINDINGS, ...saved.bindings } };
};
export const saveSettings = (s: Settings) => write("settings", s);
export const loadRecords = () => read<Records>("records", {});
export const saveRecords = (r: Records) => write("records", r);
export const loadGhost = () => read<Ghost | null>("ghost", null);
export const saveGhost = (g: Ghost) => write("ghost", g);
