import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import path from "path";

const port = Number(process.env.PORT) || 3000;

export default defineConfig({
  plugins: [
    react(),
    svgr({
      svgrOptions: {
        icon: true,
        exportType: "named",
        namedExport: "ReactComponent",
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port,
    allowedHosts: true,
    watch: {
      ignored: ["**/public/music/**"],
    },
  },
  preview: {
    host: "0.0.0.0",
    port,
    allowedHosts: true,
  },
});
