import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, '..', '');
  const backend = `http://localhost:${env.PORT || 3000}`;
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        // Em produção quem troca o nome é o Express, a partir do APP_NAME em tempo de execução.
        name: 'app-name-dev',
        transformIndexHtml: (html) =>
          command === 'serve' ? html.replaceAll('__APP_NAME__', env.APP_NAME || 'Círculo Oculto') : html,
      },
    ],
    server: {
      port: 5173,
      host: true,
      proxy: {
        '/api': backend,
        '/manifest.webmanifest': backend,
        '/socket.io': { target: backend, ws: true },
      },
    },
    // Celular antigo também joga: sem isto, um iPhone parado no iOS 15 abriria uma página em branco.
    build: { target: ['es2020', 'safari14', 'chrome87'], chunkSizeWarningLimit: 700 },
  };
});
