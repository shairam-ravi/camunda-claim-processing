import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { unlockAudio } from './sound';
import './styles/tokens.css';
import './index.css';
import './styles/components.css';
import './styles/screens.css';

// Browsers allow sound only after the user interacts with the page: unlock it on the first click or key.
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, unlockAudio, { once: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
