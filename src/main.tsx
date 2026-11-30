import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const alreadyControlled = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (alreadyControlled) window.location.reload();
  });
  let lastApplicationCheck = 0;
  const checkForApplicationUpdate = async () => {
    if (document.visibilityState !== "visible" || Date.now() - lastApplicationCheck < 5 * 60 * 1000) return;
    lastApplicationCheck = Date.now();
    try {
      const response = await fetch(`/index.html?gwiza-update=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`Update check returned HTTP ${response.status}.`);
      const latestDocument = new DOMParser().parseFromString(await response.text(), "text/html");
      const assets = (documentToCheck: Document) => [
        ...Array.from(documentToCheck.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'), (script) => script.getAttribute("src")),
        ...Array.from(documentToCheck.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]'), (link) => link.getAttribute("href")),
      ].filter((asset): asset is string => asset !== null).sort();
      if (JSON.stringify(assets(document)) !== JSON.stringify(assets(latestDocument))) window.location.reload();
    } catch (error) {
      console.warn("Could not check for a newer GWIZA app version.", error);
    }
  };
  void navigator.serviceWorker.register("/sw.js")
    .then((registration) => {
      const checkForUpdates = () => {
        if (document.visibilityState === "visible") {
          void registration.update().catch((error: unknown) => console.error("Could not check for a GWIZA update.", error));
          void checkForApplicationUpdate();
        }
      };
      checkForUpdates();
      const interval = window.setInterval(checkForUpdates, 60 * 60 * 1000);
      document.addEventListener("visibilitychange", checkForUpdates);
      window.addEventListener("pagehide", () => {
        window.clearInterval(interval);
        document.removeEventListener("visibilitychange", checkForUpdates);
      }, { once: true });
    })
    .catch((error: unknown) => console.error("Could not register the GWIZA offline/update service.", error));
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
