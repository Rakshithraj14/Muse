import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { cardSlug } from "./core/card-link";
import "./index.css";
import { watchInstallOffer } from "./install";
import { syncBrowserColor } from "./theme";

syncBrowserColor();
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncBrowserColor);

const root = createRoot(document.getElementById("root")!);
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);

const slug = cardSlug(window.location.pathname);
if (slug) {
  // Somebody else's visiting card. The visitor is not a user, so nothing is installed.
  import("./views/CardView").then(
    ({ CardView }) => show(<CardView slug={slug} />),
    (error: unknown) => {
      console.error("The card page did not load.", error);
      show(
        <main className="mx-auto max-w-[28rem] space-y-4 px-5 py-24">
          <h1>This card did not load</h1>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </main>,
      );
    },
  );
} else {
  watchInstallOffer();
  show(<App />);
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.warn("Offline support is unavailable.", error);
    });
  }
}
