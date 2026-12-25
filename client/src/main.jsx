import '@fontsource-variable/big-shoulders';
import '@fontsource-variable/instrument-sans';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import { tabStore } from './lib/api.js';
import './index.css';

// Um deploy no meio da festa troca o nome dos arquivos: quem estava com o app
// aberto recarrega para pegar a versão nova (no máximo uma vez por minuto).
window.addEventListener('vite:preloadError', () => {
  const last = Number(tabStore.get('reloaded-at') ?? 0);
  if (Date.now() - last < 60_000) return;
  tabStore.set('reloaded-at', Date.now());
  window.location.reload();
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
