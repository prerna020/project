import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'


const target = process.env.CHAT_BACKEND_URL || "http://localhost:8080";
const proxy = { "/api": { target }, "/ws": { target, ws: true } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy },
  preview: { proxy },
})
