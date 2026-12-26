import { useEffect, useRef, useState } from "react";
import type { Game, Snapshot } from "../game/game";

export function Hud({ s, game, touch }: { s: Snapshot; game: Game; touch: boolean }) {
  const map = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    game.setMinimap(map.current);
    return () => game.setMinimap(null);
  }, [game]);
  const free = s.mode === "free";
  const rpm = Math.min(1, s.rpm / 7500);
  return (
    <div className="pointer-events-none absolute inset-0 safe" data-testid="hud">
      {/* position & lap */}
      <div className="absolute left-[max(14px,env(safe-area-inset-left))] top-[max(10px,env(safe-area-inset-top))] flex flex-col items-start gap-1">
        {!free && s.mode !== "timetrial" && (
          <div className="hudbox slant flex items-baseline gap-2 px-5 py-1">
            <span className="title text-4xl sm:text-6xl text-race">{s.position}</span>
            <span className="text-lg sm:text-2xl font-extrabold text-sand">/ {s.total}</span>
          </div>
        )}
        {!free && (
          <div className="hudbox slant px-4 py-0.5 text-base sm:text-xl font-extrabold tracking-wider">
            LAP {s.lap}{s.laps < 99 ? ` / ${s.laps}` : ""}
          </div>
        )}
        <div className="hudbox slant px-4 text-xs sm:text-sm font-semibold tracking-[.2em] text-sand uppercase">{free ? "Free drive · " : ""}{s.sector}</div>
        {s.elimination >= 0 && (
          <div className={`slant px-4 py-1 font-extrabold text-base sm:text-xl ${s.inDanger ? "bg-crimson animate-pulse" : "hudbox"}`}>
            {s.inDanger ? "YOU ARE LAST · " : "ELIMINATION "}0:{String(s.elimination).padStart(2, "0")}
          </div>
        )}
      </div>

      {/* timing */}
      {!free && (
        <div className="absolute left-1/2 top-[max(8px,env(safe-area-inset-top))] -translate-x-1/2 text-center">
          <div className="hudbox slant px-5 sm:px-8 py-0.5">
            <div className="text-2xl sm:text-4xl font-extrabold tabular-nums">{s.lapTime}</div>
            <div className="text-[11px] sm:text-sm tracking-widest text-sand tabular-nums">BEST {s.bestLap} · {s.checkpoint}</div>
          </div>
          {s.delta !== null && (
            <div className={`mt-1 inline-block px-3 text-xl font-extrabold tabular-nums ${s.delta <= 0 ? "bg-emerald-700" : "bg-crimson"}`}>
              {s.delta <= 0 ? "−" : "+"}{Math.abs(s.delta).toFixed(2)}
            </div>
          )}
          {s.mode === "timetrial" && s.sectors.length > 0 && (
            <div className="hudbox mt-1 px-2 text-sm tabular-nums">{s.sectors.map((t, i) => `S${i + 1} ${t}`).join("  ·  ")}</div>
          )}
          {s.lapInvalid && <div className="mt-1 bg-crimson px-3 text-sm font-extrabold tracking-widest">LAP INVALID</div>}
        </div>
      )}

      <canvas ref={map} width={220} height={220} className={`absolute right-[max(8px,env(safe-area-inset-right))] opacity-90 ${touch ? "top-14 w-24 sm:w-40" : "top-3 w-32 sm:w-52"}`} />

      {/* centre messages: kept in the upper third so the road stays clear */}
      <div className="absolute inset-x-0 top-[21%] flex flex-col items-center gap-2 text-center">
        {s.countdown && <div key={s.countdown} className="title pop text-[22vmin] text-ivory">{s.countdown}</div>}
        {s.toast && !s.countdown && <div key={s.toastId} className="rise hudbox slant px-7 py-1 text-xl sm:text-3xl font-extrabold tracking-wide">{s.toast}</div>}
        {s.wrongWay && <div className="bg-crimson slant px-8 py-1 text-3xl font-extrabold tracking-widest animate-pulse">↶ WRONG WAY</div>}
        {s.spectating && <div className="hudbox px-4 py-1 text-lg tracking-widest text-sand">SPECTATING {s.spectating}</div>}
      </div>
      {(s.drift > 0 || s.slipstream > 0.5) && (
        <div className={`absolute inset-x-0 flex justify-center gap-3 ${touch ? "bottom-[30%]" : "bottom-[5%]"}`}>
          {s.drift > 0 && <div className="title text-3xl sm:text-4xl text-race">DRIFT {s.drift}</div>}
          {s.slipstream > 0.5 && <div className="title text-2xl sm:text-3xl text-cyan-200">SLIPSTREAM</div>}
        </div>
      )}

      {/* speed cluster */}
      <div className={`absolute flex flex-col items-end ${touch ? "left-1/2 -translate-x-1/2 bottom-0 scale-[.6] origin-bottom" : "right-[max(16px,env(safe-area-inset-right))] bottom-4"}`}>
        <div className="hudbox slant flex items-end gap-4 px-6 pt-1">
          <div className="text-right">
            <div className="title text-6xl sm:text-7xl tabular-nums" data-testid="speed">{s.speed}</div>
            <div className="text-xs tracking-[.35em] text-sand">KM/H</div>
          </div>
          <div className="pb-1 text-center">
            <div className="title text-4xl text-race">{s.gear}</div>
            <div className="text-[10px] tracking-widest text-sand">GEAR</div>
          </div>
        </div>
        <div className="mt-1 flex gap-[2px]" aria-label="RPM">
          {Array.from({ length: 22 }, (_, i) => (
            <div key={i} className={`h-2.5 w-2 -skew-x-12 ${i / 22 < rpm ? (i > 17 ? "bg-crimson" : i > 12 ? "bg-race" : "bg-ivory") : "bg-black/50"}`} />
          ))}
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <span className={`text-sm font-extrabold tracking-widest ${s.boosting ? "text-cyan-300" : "text-sand"}`}>NITRO</span>
          <div className="h-3.5 w-48 -skew-x-12 bg-black/60 p-[2px]">
            <div className={`h-full ${s.boosting ? "bg-cyan-300 shadow-[0_0_14px_#67e8f9]" : "bg-gradient-to-r from-crimson to-race"}`} style={{ width: `${s.nitro * 100}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function Diagnostics({ s }: { s: Snapshot }) {
  if (!s.diag) return null;
  return (
    <div className="absolute left-2 bottom-2 z-30 bg-black/80 p-2 font-mono text-[11px] leading-4 text-emerald-300 pointer-events-none">
      {s.diag.map((l) => <div key={l}>{l}</div>)}
      <svg width="240" height="40" className="mt-1 bg-black">
        <line x1="0" x2="240" y1="23.3" y2="23.3" stroke="#555" />
        <polyline fill="none" stroke="#6ee7b7" points={s.frames.map((f, i) => `${i * 2},${40 - Math.min(40, f)}`).join(" ")} />
      </svg>
      <div>F3 to hide · teal: racing line · yellow: checkpoints · pink: AI targets</div>
    </div>
  );
}

export function TouchControls({ game, s }: { game: Game; s: Snapshot }) {
  const [on, setOn] = useState<Record<string, boolean>>({});
  const stick = useRef<{ id: number; x: number } | null>(null);
  const [knob, setKnob] = useState(0);
  useEffect(() => {
    game.input.touchActive = true;
    return () => {
      game.input.touchActive = false;
      game.input.release();
    };
  }, [game]);

  const hold = (key: "throttle" | "brake" | "handbrake" | "nitro" | "rear" | "left" | "right", label: string, cls: string) => {
    const set = (v: boolean) => {
      if (key === "left" || key === "right") {
        const dir = key === "left" ? -1 : 1;
        if (v) game.input.touch.steer = dir;
        else if (game.input.touch.steer === dir) game.input.touch.steer = 0;
      } else game.input.touch[key] = v;
      setOn((o) => ({ ...o, [key]: v }));
    };
    return (
      <div
        className={`touchbtn ${cls}`}
        data-on={!!on[key]}
        data-testid={`touch-${key}`}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          set(true);
        }}
        onPointerUp={() => set(false)}
        onPointerCancel={() => set(false)}
        onLostPointerCapture={() => set(false)}
        onContextMenu={(e) => e.preventDefault()}
      >
        {label}
      </div>
    );
  };
  const move = (x: number) => {
    const d = Math.max(-1, Math.min(1, (x - stick.current!.x) / 60));
    game.input.touch.steer = d;
    setKnob(d);
  };
  const end = (id: number) => {
    if (stick.current?.id !== id) return;
    stick.current = null;
    game.input.touch.steer = 0;
    setKnob(0);
  };
  const mode = s.settings.touchSteer;
  const small = "touchbtn h-10 px-4 text-sm";
  return (
    <div className="pointer-events-none absolute inset-0 safe z-10">
      <div className="absolute right-2 top-2 flex gap-2">
        {(["camera", "reset", "pause"] as const).map((a) => (
          <button key={a} className={`${small} uppercase`} data-testid={`touch-${a}`} onPointerDown={() => game.touchAction(a)}>{a === "pause" ? "❚❚" : a}</button>
        ))}
      </div>
      {mode === "slider" && (
        <div
          className="pointer-events-auto absolute left-0 bottom-0 h-[55%] w-[42%] touch-none"
          data-testid="touch-steer"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            stick.current = { id: e.pointerId, x: e.clientX };
          }}
          onPointerMove={(e) => stick.current?.id === e.pointerId && move(e.clientX)}
          onPointerUp={(e) => end(e.pointerId)}
          onPointerCancel={(e) => end(e.pointerId)}
          onLostPointerCapture={(e) => end(e.pointerId)}
        >
          <div className="absolute bottom-8 left-8 h-16 w-44 rounded-full border-2 border-ivory/40 bg-carbon/35">
            <div className="absolute top-1 h-13 w-13 h-[52px] w-[52px] rounded-full bg-ivory/80 text-carbon text-center text-2xl leading-[52px]" style={{ left: 60 + knob * 58 }}>⇔</div>
          </div>
        </div>
      )}
      {mode === "buttons" && (
        <div className="absolute bottom-5 left-5 flex gap-3">
          {hold("left", "◀", "h-20 w-20 text-3xl")}
          {hold("right", "▶", "h-20 w-20 text-3xl")}
        </div>
      )}
      {mode === "tilt" && <div className="absolute bottom-4 left-4 hudbox px-3 py-1 text-sm">TILT TO STEER</div>}
      <div className="absolute bottom-4 right-4 grid grid-cols-2 items-end justify-items-end gap-3">
        {hold("nitro", "NITRO", "h-16 w-16 text-sm")}
        {hold("handbrake", "DRIFT", "h-16 w-16 text-sm")}
        {hold("brake", "BRAKE", "h-18 w-18 h-[72px] w-[72px] text-sm")}
        {hold("throttle", s.settings.autoAccel ? "AUTO" : "GAS", "h-[88px] w-[88px] text-xl")}
      </div>
    </div>
  );
}
