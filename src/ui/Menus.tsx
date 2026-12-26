import { useEffect, useState, type ReactNode } from "react";
import { DIFFICULTY, LIVERIES, RIVALS, type Difficulty } from "../config";
import type { Game, Snapshot } from "../game/game";
import type { Mode } from "../race/sim";
import { DEFAULT_BINDINGS, type Action, type Settings } from "../storage/storage";
import { formatTime } from "../utils/math";

export type Screen = "main" | "setup" | "garage" | "settings" | "controls" | "credits";

const MODE_INFO: Record<Mode, [string, string]> = {
  quick: ["Quick Race", "Six buggies, full grid, first past the gate wins."],
  timetrial: ["Time Trial", "You against the clock and your own ghost."],
  elimination: ["Elimination", "Last place is cut at 0:48, then every 28 seconds."],
  free: ["Free Drive", "No clock. Practise drifts and jumps across the circuit."],
};

function Choice<T extends string | number | boolean>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-32 shrink-0 text-sm font-semibold uppercase tracking-widest text-sand">{label}</span>
      {options.map(([v, text]) => (
        <button key={String(v)} className={`btn !px-4 !py-1 !text-base ${v === value ? "btn-on" : ""}`} aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>
      ))}
    </div>
  );
}

function Panel({ title, children, onBack, wide }: { title: string; children: ReactNode; onBack: () => void; wide?: boolean }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center safe">
      <div className={`panel rise flex max-h-full w-full flex-col ${wide ? "max-w-3xl" : "max-w-xl"} p-4 sm:p-6`}>
        <h2 className="title mb-3 text-3xl sm:text-5xl uppercase">{title}</h2>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">{children}</div>
        <div className="mt-3"><button className="btn" onClick={onBack}>← Back</button></div>
      </div>
    </div>
  );
}

export function MainMenu({ s, game, screen, setScreen }: { s: Snapshot; game: Game; screen: Screen; setScreen: (s: Screen) => void }) {
  const [mode, setMode] = useState<Mode>("quick");
  const set = (p: Partial<Settings>) => game.applySettings(p);
  const go = (to: Screen) => {
    game.audio.unlock();
    game.audio.play("click");
    game.view = to === "garage" ? "garage" : "main";
    setScreen(to);
  };
  const st = s.settings;

  if (screen === "main")
    return (
      <div className="absolute inset-0 safe bg-gradient-to-r from-carbon/80 via-carbon/25 to-transparent">
        <div className="flex h-full flex-col justify-center gap-[2.5vh] sm:pl-8">
          <div>
            <h1 className="title text-[clamp(2.8rem,13vh,7.5rem)]">DUNE<span className="text-race"> RUSH</span></h1>
            <p className="text-[clamp(.75rem,2.4vh,1.15rem)] font-semibold uppercase tracking-[.5em] text-sand">Desert Racing · The Red Mirage</p>
          </div>
          <nav className="grid w-[min(34rem,100%)] landscape:w-[min(34rem,54%)] grid-cols-2 gap-2">
            {(Object.keys(MODE_INFO) as Mode[]).map((m, i) => (
              <button key={m} data-testid={`menu-${m}`} className={`btn !justify-start !py-[clamp(.3rem,1.8vh,.8rem)] ${i === 0 ? "btn-primary" : ""}`} onClick={() => { setMode(m); go("setup"); }}>{MODE_INFO[m][0]}</button>
            ))}
            {(["garage", "settings", "controls", "credits"] as Screen[]).map((m) => (
              <button key={m} data-testid={`menu-${m}`} className="btn !justify-start !py-[clamp(.2rem,1vh,.5rem)] !text-base" onClick={() => go(m)}>{m}</button>
            ))}
          </nav>
          <div className="text-sm tracking-widest text-ivory/80 uppercase">
            {s.records.bestLap ? `Lap record ${formatTime(s.records.bestLap)}` : "No lap record yet"} · {s.records.wins ?? 0} wins
          </div>
        </div>
      </div>
    );

  if (screen === "setup")
    return (
      <Panel title={MODE_INFO[mode][0]} onBack={() => go("main")}>
        <p className="text-lg text-ivory/85">{MODE_INFO[mode][1]}</p>
        {(mode === "quick" || mode === "elimination") && (
          <Choice<Difficulty> label="Difficulty" value={st.difficulty} options={(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => [d, DIFFICULTY[d].label])} onPick={(difficulty) => set({ difficulty })} />
        )}
        {(mode === "quick" || mode === "timetrial") && <Choice label="Laps" value={st.laps} options={[[1, "1"], [2, "2"], [3, "3"], [5, "5"]]} onPick={(laps) => set({ laps })} />}
        {mode === "quick" && (
          <ul className="grid grid-cols-1 gap-x-4 text-sm text-ivory/75 sm:grid-cols-2">
            {RIVALS.map((r) => (
              <li key={r.name}><b className="mr-2 inline-block h-2.5 w-2.5" style={{ background: "#" + r.color.toString(16).padStart(6, "0") }} /><b>{r.name}</b> — {r.title}</li>
            ))}
          </ul>
        )}
        <button className="btn btn-primary !text-2xl" data-testid="start" onClick={() => { setScreen("main"); game.start(mode); }}>Start engines →</button>
      </Panel>
    );

  if (screen === "garage") {
    const livery = LIVERIES[st.livery];
    return (
      <div
        className="absolute inset-0 touch-none"
        onPointerMove={(e) => { if (e.buttons) game.garageAngle -= e.movementX * 0.008 || 0; }}
      >
        <div className="panel rise absolute left-0 top-0 flex h-full w-[min(25rem,62%)] flex-col gap-3 overflow-y-auto safe">
          <h2 className="title text-4xl uppercase">Garage</h2>
          <div>
            <div className="mb-1 text-sm uppercase tracking-widest text-sand">Livery — {livery.name}</div>
            <div className="flex flex-wrap gap-2">
              {LIVERIES.map((l, i) => (
                <button key={l.name} aria-label={l.name} className={`h-9 w-9 -skew-x-6 border-2 ${st.livery === i && st.color === null ? "border-ivory scale-110" : "border-black/40"}`} style={{ background: `linear-gradient(135deg, #${l.color.toString(16).padStart(6, "0")} 68%, #${l.accent.toString(16).padStart(6, "0")} 68%)` }} onClick={() => set({ livery: i, color: null })} />
              ))}
            </div>
          </div>
          <label className="flex items-center gap-3 text-sm uppercase tracking-widest text-sand">
            Custom paint
            <input type="color" className="h-9 w-16 cursor-pointer bg-transparent" value={"#" + (st.color ?? livery.color).toString(16).padStart(6, "0")} onChange={(e) => set({ color: parseInt(e.target.value.slice(1), 16) })} />
          </label>
          <div className="flex items-center gap-2">
            <span className="text-sm uppercase tracking-widest text-sand">Number</span>
            <button className="btn !px-3 !py-0" aria-label="previous number" onClick={() => set({ number: ((st.number + 97) % 99) + 1 })}>−</button>
            <span className="title w-14 text-center text-4xl">{st.number}</span>
            <button className="btn !px-3 !py-0" aria-label="next number" onClick={() => set({ number: (st.number % 99) + 1 })}>+</button>
          </div>
          <dl className="grid grid-cols-2 text-sm text-ivory/85">
            {[["Chassis", "Tubular space frame"], ["Mass", "1 150 kg"], ["Power", "215 kW"], ["Drive", "4WD, 40:60"], ["Travel", "0.55 m independent"], ["Top speed", "≈195 km/h, 220+ boost"]].map(([a, b]) => (
              <div key={a} className="contents"><dt className="text-sand">{a}</dt><dd>{b}</dd></div>
            ))}
          </dl>
          <p className="text-xs text-ivory/60">Drag the view to rotate. Choices are saved on this device.</p>
          <button className="btn" onClick={() => go("main")}>← Back</button>
        </div>
        <div className="absolute bottom-4 right-4 flex gap-2">
          <button className="btn" aria-label="rotate left" onClick={() => (game.garageAngle -= 0.5)}>⟲</button>
          <button className="btn" aria-label="rotate right" onClick={() => (game.garageAngle += 0.5)}>⟳</button>
        </div>
      </div>
    );
  }
  if (screen === "settings") return <Panel title="Settings" onBack={() => go("main")} wide><SettingsBody s={s} game={game} /></Panel>;
  if (screen === "controls") return <Panel title="Controls" onBack={() => go("main")} wide><ControlsBody s={s} game={game} /></Panel>;
  return (
    <Panel title="Credits" onBack={() => go("main")}>
      <p><b>DUNE RUSH — Desert Racing.</b> An original game. Circuit, vehicles, textures, sound and score are generated by this project's own code; no third-party art, models or recordings are used, and all sponsors and drivers are fictional.</p>
      <p className="text-ivory/75">Open source: Three.js (MIT), React (MIT), Barlow Condensed by Jeremy Tribby (SIL OFL 1.1), Tailwind CSS (MIT), Vite (MIT). Full notices ship with the source package.</p>
    </Panel>
  );
}

export function SettingsBody({ s, game }: { s: Snapshot; game: Game }) {
  const st = s.settings;
  const set = (p: Partial<Settings>) => game.applySettings(p);
  return (
    <>
      <Choice label="Graphics" value={st.quality} options={[["auto", "Auto"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["ultra", "Ultra"]]} onPick={(quality) => set({ quality })} />
      <p className="text-xs text-ivory/60">Active tier: {s.quality}. Auto lowers resolution, then effects, when the frame rate drops. F3 shows diagnostics.</p>
      {(["master", "engine", "effects", "music"] as const).map((k) => (
        <label key={k} className="flex items-center gap-2">
          <span className="w-32 text-sm font-semibold uppercase tracking-widest text-sand">{k}</span>
          <input type="range" min={0} max={1} step={0.05} value={st[k]} onChange={(e) => set({ [k]: Number(e.target.value) })} className="w-56 accent-orange-500" aria-label={`${k} volume`} />
          <span className="w-10 tabular-nums">{Math.round(st[k] * 100)}</span>
        </label>
      ))}
      <Choice label="Audio" value={st.muted} options={[[false, "On"], [true, "Muted"]]} onPick={(muted) => set({ muted })} />
      <Choice label="Motion" value={st.reducedMotion} options={[[false, "Full"], [true, "Reduced"]]} onPick={(reducedMotion) => set({ reducedMotion })} />
      <Choice label="Camera" value={st.camera} options={[[0, "Chase"], [1, "Close"], [2, "Hood"], [3, "Cockpit"]]} onPick={(camera) => set({ camera })} />
    </>
  );
}

const LABELS: Record<Action, string> = { throttle: "Accelerate", brake: "Brake / reverse", left: "Steer left", right: "Steer right", handbrake: "Handbrake", nitro: "Nitro", camera: "Camera", reset: "Reset vehicle", rear: "Rear view", pause: "Pause", mute: "Toggle audio" };

export function ControlsBody({ s, game }: { s: Snapshot; game: Game }) {
  const [waiting, setWaiting] = useState<Action | null>(null);
  const st = s.settings;
  useEffect(() => {
    if (!waiting) return;
    const fn = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code !== "Escape" || waiting === "pause") {
        const bindings = Object.fromEntries((Object.keys(st.bindings) as Action[]).map((a) => [a, st.bindings[a].filter((c) => c !== e.code)])) as Settings["bindings"];
        bindings[waiting] = [e.code];
        game.applySettings({ bindings });
      }
      setWaiting(null);
    };
    window.addEventListener("keydown", fn, true);
    return () => window.removeEventListener("keydown", fn, true);
  }, [waiting, st.bindings, game]);
  const pretty = (c: string) => c.replace(/^Key|^Digit/, "").replace("Arrow", "↕ ").replace(/Left$|Right$/, (m) => (c.startsWith("Shift") ? "" : m));
  return (
    <>
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {(Object.keys(LABELS) as Action[]).map((a) => (
          <button key={a} className={`btn !justify-between !px-4 !py-1 !text-sm ${waiting === a ? "btn-on" : ""}`} onClick={() => setWaiting(a)}>
            <span>{LABELS[a]}</span>
            <span className="text-race">{waiting === a ? "press a key…" : [...new Set(st.bindings[a].map(pretty))].join(" / ") || "unbound"}</span>
          </button>
        ))}
      </div>
      <button className="btn !py-1 !text-sm" onClick={() => game.applySettings({ bindings: DEFAULT_BINDINGS })}>Restore default keys</button>
      <Choice label="Touch steering" value={st.touchSteer} options={[["slider", "Slider"], ["buttons", "Buttons"], ["tilt", "Tilt"]]} onPick={(touchSteer) => {
        const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
        if (touchSteer === "tilt" && D?.requestPermission) D.requestPermission().then((r) => game.applySettings({ touchSteer: r === "granted" ? "tilt" : "slider" })).catch(() => game.applySettings({ touchSteer: "slider" }));
        else game.applySettings({ touchSteer });
      }} />
      <Choice label="Auto throttle" value={st.autoAccel} options={[[false, "Off"], [true, "On"]]} onPick={(autoAccel) => game.applySettings({ autoAccel })} />
      <p className="text-sm text-ivory/70">Gamepad (standard layout): left stick steer · RT gas · LT brake · A handbrake · B/RB nitro · Y camera · X reset · LB rear view · Start pause.</p>
      <p className="text-sm text-ivory/70">Tips: hold the handbrake into a corner and counter-steer to drift. Drifts, slipstream, clean landings and overtakes refill nitro.</p>
    </>
  );
}
