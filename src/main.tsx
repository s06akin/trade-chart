import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { migrateLegacyStorage } from './lib/storage';
import './styles.css';

// Одноразовая миграция localStorage (pinechart.* → tradechart.*) до монтирования React.
try {
  migrateLegacyStorage();
} catch {
  // миграция некритична — молча продолжаем
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Не найден контейнер #root');

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
