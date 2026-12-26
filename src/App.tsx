import { useEffect, useRef, useState } from "react";
import { Game, type Snapshot } from "./game/game";
import { formatTime } from "./utils/math";
import { Diagnostics, Hud, TouchControls } from "./ui/Hud";
import { ControlsBody, MainMenu, SettingsBody, type Screen } from "./ui/Menus";

function Results({ s, game }: { s: Snapshot; game: Game }) {
  const me = s.results.find((r) => r.isPlayer);
  const title = s.mode === "timetrial" ? "Time trial complete" : me?.eliminated ? `Eliminated — P${me.position}` : me?.position === 1 ? "Victory!" : `Finished P${me?.position}`;
  return (
    <div className="absolute inset-0 flex items-center justify-center safe lg:justify-start lg:pl-10" data-testid="results">
      <div className="panel rise flex max-h-full w-full max-w-3xl flex-col p-3 sm:p-5">
        <h2 className="title text-3xl sm:text-5xl uppercase">{title}</h2>
        <div className="text-sm uppercase tracking-widest text-sand">{s.stats.record || `The Red Mirage · ${s.stats.difficulty}`}</div>
        <div className="my-2 min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-sm sm:text-base tabular-nums">
            <thead className="text-xs uppercase tracking-widest text-sand">
              <tr><th>Pos</th><th>Driver</th><th>Time</th><th>Gap</th><th>Best lap</th><th className="hidden sm:table-cell">Laps</th><th>Passes</th></tr>
            </thead>
            <tbody>
              {s.results.map((r) => (
                <tr key={r.name} className={`border-t border-ivory/10 ${r.isPlayer ? "bg-race/25 font-extrabold" : ""}`}>
                  <td className="py-1 pl-1">{r.position}</td>
                  <td><span className="mr-2 inline-block h-2.5 w-2.5" style={{ background: "#" + r.color.toString(16).padStart(6, "0") }} />{r.name} <span className="text-ivory/50">#{r.number}</span></td>
                  <td>{r.time}</td><td>{r.gap}</td><td>{r.best}</td>
                  <td className="hidden sm:table-cell text-xs text-ivory/70">{r.laps.join("  ")}</td>
                  <td>{r.overtakes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-ivory/80">
          <span>Overtakes <b>{s.stats.overtakes}</b></span><span>Drift total <b>{s.stats.drift}</b></span><span>Best drift <b>{s.stats.bestDrift}</b></span><span>Resets <b>{s.stats.resets}</b></span>
          <span>Lap record <b>{s.records.bestLap ? formatTime(s.records.bestLap) : "—"}</b></span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-primary" data-testid="restart" onClick={() => game.restart()}>Race again</button>
          <button className="btn" data-testid="replay" onClick={() => game.startReplay()}>Watch replay</button>
          <button className="btn" data-testid="to-menu" onClick={() => game.toMenu()}>Main menu</button>
        </div>
      </div>
    </div>
  );
}

function PauseMenu({ s, game }: { s: Snapshot; game: Game }) {
  const [tab, setTab] = useState<"menu" | "settings" | "controls">("menu");
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-carbon/55 safe" data-testid="pause">
      <div className="panel flex max-h-full w-full max-w-2xl flex-col gap-3 p-5">
        <h2 className="title text-4xl uppercase">{tab === "menu" ? "Paused" : tab}</h2>
        {tab === "menu" ? (
          <div className="flex flex-col items-start gap-2">
            <button className="btn btn-primary" data-testid="resume" onClick={() => game.resume()}>Resume</button>
            <button className="btn" onClick={() => game.restart()}>Restart</button>
            <button className="btn" onClick={() => setTab("settings")}>Settings</button>
            <button className="btn" onClick={() => setTab("controls")}>Controls</button>
            <button className="btn" data-testid="quit" onClick={() => game.toMenu()}>Quit to menu</button>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">{tab === "settings" ? <SettingsBody s={s} game={game} /> : <ControlsBody s={s} game={game} />}</div>
            <div><button className="btn" onClick={() => setTab("menu")}>← Back</button></div>
          </>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [s, setS] = useState<Snapshot | null>(null);
  const [screen, setScreen] = useState<Screen>("main");
  const [touch, setTouch] = useState(() => matchMedia("(pointer: coarse)").matches);
  const [portrait, setPortrait] = useState(() => innerHeight > innerWidth);

  useEffect(() => {
    const g = new Game(canvas.current!);
    const off = g.subscribe(setS);
    setGame(g);
    void g.init();
    if (location.hash.includes("test")) (window as unknown as { __dune: Game }).__dune = g;
    const onTouch = () => setTouch(true);
    const onSize = () => setPortrait(innerHeight > innerWidth);
    addEventListener("touchstart", onTouch, { once: true });
    addEventListener("resize", onSize);
    return () => {
      off();
      g.dispose();
      removeEventListener("touchstart", onTouch);
      removeEventListener("resize", onSize);
    };
  }, []);

  const state = s?.state ?? "loading";
  const driving = state === "countdown" || state === "racing";
  useEffect(() => {
    if (touch && portrait && driving) game?.pause();
  }, [touch, portrait, driving, game]);

  return (
    <main className="relative h-full w-full" data-state={state}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />

      {(state === "loading" || state === "error") && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-[radial-gradient(ellipse_at_50%_70%,#6b3418,#13110f_70%)] p-6 text-center">
          <h1 className="title text-6xl sm:text-8xl">DUNE<span className="text-race"> RUSH</span></h1>
          {state === "loading" ? (
            <>
              <div className="h-2 w-72 max-w-full -skew-x-12 bg-black/60">
                <div className="h-full bg-race transition-[width] duration-300" style={{ width: `${(s?.progress ?? 0) * 100}%` }} />
              </div>
              <div className="text-sm uppercase tracking-[.3em] text-sand">{s?.status ?? "Loading"}…</div>
            </>
          ) : (
            <>
              <p className="max-w-md text-lg">The game could not start: {s?.status}</p>
              <button className="btn btn-primary" onClick={() => location.reload()}>Retry</button>
            </>
          )}
        </div>
      )}

      {game && s && (
        <>
          {state === "menu" && <MainMenu s={s} game={game} screen={screen} setScreen={setScreen} />}
          {(driving || state === "paused") && <Hud s={s} game={game} touch={touch} />}
          {driving && touch && !s.spectating && <TouchControls game={game} s={s} />}
          {state === "racing" && s.spectating && (
            <div className="absolute bottom-4 left-4 flex gap-2">
              <button className="btn btn-primary" onClick={() => game.restart()}>Restart</button>
              <button className="btn" onClick={() => game.showResults()}>Results</button>
            </div>
          )}
          {state === "intro" && (
            <div className="absolute inset-0 flex flex-col justify-between" onPointerDown={() => game.skipIntro()}>
              <div className="h-[9vh] bg-black" />
              <div className="flex items-end justify-between safe">
                <div key={s.caption} className="title rise text-3xl sm:text-6xl">{s.caption}</div>
                <button className="btn" data-testid="skip">Skip ▸▸</button>
              </div>
              <div className="h-[9vh] bg-black" />
            </div>
          )}
          {state === "finished" && (
            <div className="absolute inset-x-0 top-[14%] flex flex-col items-center gap-4">
              <div className="title pop text-6xl sm:text-8xl">{s.eliminated ? "ELIMINATED" : "FINISH!"}</div>
              {s.eliminated ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <button className="btn btn-primary" onClick={() => game.restart()}>Quick restart</button>
                  <button className="btn" data-testid="spectate" onClick={() => game.spectateRace()}>Spectate</button>
                  <button className="btn" onClick={() => game.showResults()}>Results</button>
                </div>
              ) : (
                <button className="btn" onClick={() => game.showResults()}>Results →</button>
              )}
            </div>
          )}
          {state === "results" && <Results s={s} game={game} />}
          {state === "replay" && (
            <div className="absolute inset-0 flex flex-col justify-between">
              <div className="h-[8vh] bg-black" />
              <div className="flex items-end justify-between safe">
                <div className="title text-3xl sm:text-5xl text-race">● REPLAY</div>
                <button className="btn" data-testid="end-replay" onClick={() => game.endReplay()}>Skip replay</button>
              </div>
              <div className="h-[8vh] bg-black" />
            </div>
          )}
          {state === "paused" && <PauseMenu s={s} game={game} />}
          <Diagnostics s={s} />
          {s.contextLost && <div className="absolute inset-0 z-40 grid place-items-center bg-carbon text-center text-xl">Graphics context lost — waiting for the browser to restore it…</div>}
        </>
      )}

      {touch && portrait && state !== "loading" && state !== "menu" && state !== "results" && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-carbon/95 p-8 text-center">
          <div className="text-6xl">⟳</div>
          <div className="title text-4xl">ROTATE TO LANDSCAPE</div>
          <p className="text-sand">The race is paused until your device is sideways.</p>
          <button className="btn" onClick={() => game?.toMenu()}>Back to menu</button>
        </div>
      )}
    </main>
  );
}
