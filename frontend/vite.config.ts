import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const backend = process.env.ORDERFLOW_DEV_API_TARGET || 'http://localhost:8000'
const proxy = {
  '/api': { target: backend },
  '/health': { target: backend },
  '/ready': { target: backend },
  '/docs': { target: backend },
  '/openapi.json': { target: backend },
  '/ws': { target: backend, ws: true },
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: { proxy },
  preview: { proxy },
})
