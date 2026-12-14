import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// REST Binance идёт через прокси dev/preview-сервера (без ключей, CORS не нужен):
// спот — data-api.binance.vision, USDⓈ-M фьючерсы — fapi.binance.com.
// WebSocket к data-stream.binance.vision / fstream.binance.com ходит напрямую из браузера.
const binanceProxy = {
  '/binance-api': {
    target: 'https://data-api.binance.vision',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/binance-api/, ''),
  },
  '/binance-fapi': {
    target: 'https://fapi.binance.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/binance-fapi/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: binanceProxy,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: binanceProxy,
  },
});
