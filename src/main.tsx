import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

// Redirect 127.0.0.1 to localhost before authentication so Google Sign-In works cleanly
const currentUrl = new URL(window.location.href);
if (currentUrl.hostname === '127.0.0.1') {
  currentUrl.hostname = 'localhost';
  window.location.replace(currentUrl.toString());
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
