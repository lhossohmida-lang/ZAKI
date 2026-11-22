import React from 'react';
import ReactDOM from 'react-dom/client';
// Font bundled locally (offline) — Windows 7 has no good Arabic UI font besides Tahoma.
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import './index.css';
import App from './App';
import { installScannerGuard } from './lib/scanner';

// Barcode scanners must work whatever the Windows keyboard layout (FR / AR / EN).
installScannerGuard();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
