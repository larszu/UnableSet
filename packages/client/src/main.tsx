import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { connectToHost } from './ws.js';
import './index.css';

connectToHost();

// Nach einem neuen Build des Hosts gibt es die nachgeladenen Chunks (z. B. den
// PDF-Viewer) der alten Seite nicht mehr: einmal neu laden statt Fehler zeigen.
const RELOAD_KEY = 'unableset-chunk-reload';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 10_000) return; // nicht in einer Schleife neu laden
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // ohne sessionStorage trotzdem einmal neu laden
  }
  event.preventDefault();
  window.location.reload();
});

// PWA: Offline-Shell (nur im Build — der Vite-Dev-Server liefert kein sw.js)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // Ohne SW funktioniert alles weiter — nur kein Offline-Start
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
