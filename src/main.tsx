import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Load optional web fonts asynchronously when online so offline/firewalled
// Windows kiosks render immediately with local Tahoma/system fonts.
try {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Vazirmatn:wght@400;500;600;700;800&display=swap';
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  }
} catch {
  // Ignore font loader issues on restricted environments
}

createRoot(document.getElementById('root')!).render(<App />);
