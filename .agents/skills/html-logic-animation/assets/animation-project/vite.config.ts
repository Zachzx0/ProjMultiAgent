import { defineConfig } from "vite";
import animationConfig from "./animation.config.json";

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@tutorial-anim": animationConfig.tutorialAnimEntry,
    },
    dedupe: ["three"],
  },
  server: {
    port: 4318,
    fs: {
      allow: [animationConfig.libraryRoot],
    },
  },
  build: {
    outDir: animationConfig.outDir,
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
});
