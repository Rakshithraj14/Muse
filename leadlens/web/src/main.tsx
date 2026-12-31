import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { watchInstallOffer } from "./install";
import { syncBrowserColor } from "./theme";

watchInstallOffer();
syncBrowserColor();
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncBrowserColor);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
    console.warn("Offline support is unavailable.", error);
  });
}
