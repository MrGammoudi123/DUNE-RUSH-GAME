/** Fixed-step accumulator: simulation results do not depend on the display refresh rate. */
export class FixedStepper {
  private acc = 0;
  constructor(public readonly step: number, private maxFrame = 0.1) {}

  /** Runs the simulation and returns the interpolation factor for rendering. */
  advance(frameDt: number, fn: (dt: number) => void) {
    this.acc += Math.min(frameDt, this.maxFrame);
    while (this.acc >= this.step - 1e-9) {
      fn(this.step);
      this.acc -= this.step;
    }
    return Math.max(0, this.acc / this.step);
  }

  reset() {
    this.acc = 0;
  }
}
