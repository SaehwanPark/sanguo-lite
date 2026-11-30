import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

const webRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: webRoot,
  base: "./",
  plugins: [preact()],
  server: { port: 4175, strictPort: true },
  preview: { port: 4175, strictPort: true },
  build: { outDir: "../../dist/web", emptyOutDir: true },
});
