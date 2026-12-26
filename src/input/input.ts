import type { Controls } from "../physics/vehicle";
import type { Action, Settings } from "../storage/storage";
import { clamp } from "../utils/math";

export interface TouchState { steer: number; throttle: boolean; brake: boolean; handbrake: boolean; nitro: boolean; rear: boolean }
export const emptyTouch = (): TouchState => ({ steer: 0, throttle: false, brake: false, handbrake: false, nitro: false, rear: false });

/** Keyboard + gamepad + touch merged into one set of vehicle controls. */
export class InputManager {
  private keys = new Set<string>();
  touch = emptyTouch();
  touchActive = false;
  tilt = 0;
  rearHeld = false;
  private steer = 0;
  private padButtons: boolean[] = [];
  private cleanup: (() => void)[] = [];
  onAction: (a: "camera" | "reset" | "pause" | "mute" | "any") => void = () => {};

  constructor(private settings: () => Settings) {
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => window.removeEventListener(type, fn as EventListener));
    };
    on("keydown", (e) => {
      const action = this.actionFor(e.code);
      const inUI = e.target instanceof HTMLElement && /^(INPUT|SELECT|BUTTON)$/.test(e.target.tagName);
      if (action && !(inUI && (e.code === "Space" || e.code.startsWith("Arrow")))) e.preventDefault();
      this.keys.add(e.code);
      this.onAction("any");
      if (!e.repeat && (action === "camera" || action === "reset" || action === "pause" || action === "mute")) this.onAction(action);
    });
    on("keyup", (e) => this.keys.delete(e.code));
    on("blur", () => this.release());
    on("deviceorientation", (e) => {
      const angle = screen.orientation?.angle ?? 0;
      const g = angle === 90 ? (e.beta ?? 0) : angle === 270 ? -(e.beta ?? 0) : (e.gamma ?? 0);
      this.tilt = clamp(g / 24, -1, 1);
    });
  }

  private actionFor(code: string): Action | null {
    const b = this.settings().bindings;
    return (Object.keys(b) as Action[]).find((a) => b[a].includes(code)) ?? null;
  }

  private down(a: Action) {
    return this.settings().bindings[a].some((k) => this.keys.has(k));
  }

  release() {
    this.keys.clear();
    this.touch = emptyTouch();
  }

  read(out: Controls, dt: number, forwardSpeed: number) {
    const s = this.settings();
    let target = (this.down("right") ? 1 : 0) - (this.down("left") ? 1 : 0);
    let throttle = this.down("throttle") ? 1 : 0;
    let brake = this.down("brake") ? 1 : 0;
    let handbrake = this.down("handbrake");
    let nitro = this.down("nitro");
    let rear = this.down("rear");
    // keyboard steering ramps in and returns quickly
    const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 7 : 3.6;
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    let steer = this.steer;

    if (this.touchActive) {
      const t = this.touch;
      const ts = s.touchSteer === "tilt" ? this.tilt : t.steer;
      if (Math.abs(ts) > 0.02) steer = ts;
      brake = Math.max(brake, t.brake ? 1 : 0);
      throttle = Math.max(throttle, t.throttle || (s.autoAccel && !t.brake) ? 1 : 0);
      handbrake ||= t.handbrake;
      nitro ||= t.nitro;
      rear ||= t.rear;
    }

    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.12)) / 0.88);
      const x = dz(pad.axes[0] ?? 0);
      if (x) steer = Math.sign(x) * Math.pow(Math.abs(x), 1.4);
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      handbrake ||= !!pad.buttons[0]?.pressed;
      nitro ||= !!(pad.buttons[1]?.pressed || pad.buttons[5]?.pressed);
      rear ||= !!pad.buttons[4]?.pressed;
      const edge = (i: number, a: "camera" | "reset" | "pause") => {
        const p = !!pad.buttons[i]?.pressed;
        if (p && !this.padButtons[i]) this.onAction(a);
        this.padButtons[i] = p;
      };
      edge(3, "camera");
      edge(2, "reset");
      edge(9, "pause");
    }
    this.rearHeld = rear;
    out.steer = steer;
    out.throttle = throttle;
    out.brake = brake;
    out.handbrake = handbrake;
    out.nitro = nitro;
    void forwardSpeed;
  }

  /** Gamepad start button while menus or pause are open. */
  pollMenuPad() {
    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    const p = !!pad?.buttons[9]?.pressed;
    if (p && !this.padButtons[9]) this.onAction("pause");
    this.padButtons[9] = p;
  }

  dispose() {
    this.cleanup.forEach((f) => f());
  }
}
