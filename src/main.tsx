import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {loadAppearancePrefs, saveAppearancePrefs} from './core/readerPrefs';
import './index.css';

saveAppearancePrefs(loadAppearancePrefs());

createRoot(document.getElementById('root')!).render(<App />);
