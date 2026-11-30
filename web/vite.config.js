import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
      react(),
      tailwindcss(),
  ],
  server: {
    // Both go to the dashboard's nginx, port-forwarded by run.sh: /api to the backend,
    // /feeds to the outside fire data (see default.conf.template).
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/feeds': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    }
  }
})
