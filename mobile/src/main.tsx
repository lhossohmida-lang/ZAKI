import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import './index.css';
import App from './App';
import WorkerApp from './worker/WorkerApp';
import CustomerCatalog from './CustomerCatalog';
import AppUpdaterNotice from './AppUpdater';

// one code base, two APKs: «shop» (owner) and «shop عامل» (built with --mode worker)
const Root = import.meta.env.MODE === 'worker' || import.meta.env.VITE_MODE === 'worker' ? WorkerApp : import.meta.env.MODE === 'customer' ? CustomerCatalog : App;

async function startApp() {
  // The browser Barcode Detection API is missing in some browsers. The WASM
  // polyfill keeps customer price scanning available there; native apps use ML Kit.
  if (import.meta.env.MODE === 'customer') await import('barcode-detector/polyfill');
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <>
        <Root />
        <AppUpdaterNotice />
      </>
    </React.StrictMode>,
  );
}

void startApp();
