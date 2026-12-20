import '@fontsource-variable/inter';
import '@fontsource/bebas-neue';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';
import { LibraryProvider } from './state/LibraryContext';
import { SetupGate } from './components/setup/SetupGate';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <LibraryProvider>
        <SetupGate>
          <App />
        </SetupGate>
      </LibraryProvider>
    </BrowserRouter>
  </StrictMode>,
);
