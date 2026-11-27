import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5175, fs: { allow: ["../.."] },   // docs/guide/*.md live at the repo root
            proxy: { "/api": { target: "http://127.0.0.1:4545", changeOrigin: false } } },
});
