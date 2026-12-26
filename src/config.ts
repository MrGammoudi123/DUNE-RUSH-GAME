/** Central tuning. SI units (metres, seconds, kilograms, newtons). */
export const PHYSICS = {
  step: 1 / 120,
  gravity: 12, // slightly above 9.81 for a weightier arcade feel
  mass: 1150,
  halfTrack: 1.02,
  wheelBase: 2.9,
  hardpointY: 0.05,
  restLength: 0.55,
  wheelRadius: 0.48,
  spring: 26000,
  damping: 3300,
  rebound: 6800,
  antiRoll: 9000,
  engineForce: 10200,
  enginePower: 215000,
  nitroForce: 4800,
  reverseForce: 4200,
  brakeForce: 17000,
  drag: 1.2,
  peakSlip: 0.13,
  maxSteerLow: 0.55,
  maxSteerHigh: 0.13,
};

export type SurfaceId = "compact" | "loose" | "rock" | "wet" | "water" | "offroad";
export const SURFACES: Record<SurfaceId, { grip: number; roll: number; dust: number; color: number }> = {
  compact: { grip: 1.32, roll: 0.018, dust: 0.7, color: 0xd9a86c },
  loose: { grip: 1.12, roll: 0.05, dust: 1.3, color: 0xe4b877 },
  rock: { grip: 1.38, roll: 0.022, dust: 0.75, color: 0xb9805a },
  wet: { grip: 1.02, roll: 0.035, dust: 0.1, color: 0x8a6a48 },
  water: { grip: 0.9, roll: 0.07, dust: 0, color: 0xbfd8d6 },
  offroad: { grip: 0.98, roll: 0.11, dust: 1.5, color: 0xdcae70 },
};

export interface DriverProfile {
  name: string;
  title: string;
  number: number;
  color: number;
  accent: number;
  pace: number; // cornering speed multiplier
  late: number; // braking lateness
  aggression: number;
  defend: number;
  nitroAt: number; // meter level before boosting
  mistake: number; // mistakes per second
  lineBias: number;
}

export const RIVALS: DriverProfile[] = [
  { name: "VIPER", title: "Aggressive overtaker, late braker", number: 13, color: 0x2e8b3a, accent: 0xd7ff2f, pace: 0.995, late: 1.12, aggression: 1, defend: 0.5, nitroAt: 0.3, mistake: 0.028, lineBias: 0.3 },
  { name: "GHOST", title: "Precise lines, consistent cornering", number: 7, color: 0xd9dde0, accent: 0x39434f, pace: 1.01, late: 0.97, aggression: 0.45, defend: 0.4, nitroAt: 0.55, mistake: 0.006, lineBias: 0 },
  { name: "TITAN", title: "Strong defender, unshakeable", number: 88, color: 0x1f4f9e, accent: 0xf2b134, pace: 0.985, late: 1.0, aggression: 0.55, defend: 1, nitroAt: 0.65, mistake: 0.01, lineBias: -0.5 },
  { name: "NOVA", title: "Strategic nitro, fearless jumper", number: 42, color: 0x6c2fa0, accent: 0x35e0e6, pace: 0.998, late: 1.04, aggression: 0.7, defend: 0.5, nitroAt: 0.6, mistake: 0.016, lineBias: -0.8 },
  { name: "RAVEN", title: "Patient, strikes when it counts", number: 3, color: 0x17181c, accent: 0xc8202c, pace: 1.0, late: 0.99, aggression: 0.6, defend: 0.55, nitroAt: 0.5, mistake: 0.01, lineBias: 0.8 },
];

export type Difficulty = "rookie" | "pro" | "expert";
export const DIFFICULTY: Record<Difficulty, { label: string; pace: number; mistake: number; reaction: number; nitro: number }> = {
  rookie: { label: "Rookie", pace: 0.81, mistake: 2.2, reaction: 0.3, nitro: 0.3 },
  pro: { label: "Pro", pace: 0.93, mistake: 1.2, reaction: 0.16, nitro: 0.7 },
  expert: { label: "Expert", pace: 1.02, mistake: 0.5, reaction: 0.06, nitro: 1 },
};

export const LIVERIES = [
  { name: "Mirage Orange", color: 0xe85d14, accent: 0x111111 },
  { name: "Ivory Dune", color: 0xe9dfc8, accent: 0xb3261e },
  { name: "Canyon Red", color: 0x9e1b17, accent: 0xf4e3c1 },
  { name: "Oasis Teal", color: 0x0f7f83, accent: 0xffd166 },
  { name: "Carbon Night", color: 0x202226, accent: 0xff6a13 },
  { name: "Solar Gold", color: 0xe0a21a, accent: 0x1c1c1c },
];

export type Quality = "low" | "medium" | "high" | "ultra";
export interface QualityPreset {
  pixelRatio: number;
  shadow: number;
  msaa: number;
  volumetric: number; // raymarch steps (0 = analytic fog only)
  ssao: boolean;
  bloom: boolean;
  reflection: number; // planar reflection resolution (0 = sky approximation)
  particles: number;
  props: number;
  heat: boolean;
}
export const QUALITY: Record<Quality, QualityPreset> = {
  low: { pixelRatio: 0.7, shadow: 0, msaa: 0, volumetric: 0, ssao: false, bloom: false, reflection: 0, particles: 350, props: 0.35, heat: false },
  medium: { pixelRatio: 1, shadow: 1024, msaa: 0, volumetric: 0, ssao: false, bloom: true, reflection: 256, particles: 800, props: 0.65, heat: true },
  high: { pixelRatio: 1.25, shadow: 2048, msaa: 4, volumetric: 14, ssao: false, bloom: true, reflection: 512, particles: 1400, props: 1, heat: true },
  ultra: { pixelRatio: 2, shadow: 4096, msaa: 4, volumetric: 26, ssao: true, bloom: true, reflection: 1024, particles: 2200, props: 1, heat: true },
};
