import { createRoot } from "react-dom/client";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-800.css";
import "@fontsource/barlow-condensed/latin-900-italic.css";
import "./index.css";
import App from "./App";

// No StrictMode: the game owns a WebGL context that must be created exactly once.
createRoot(document.getElementById("root")!).render(<App />);

// Offline support (only where service workers are available, i.e. http/https hosting).
if ("serviceWorker" in navigator && location.protocol.startsWith("http") && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* offline installation unavailable: the game still runs online */
    });
  });
}
