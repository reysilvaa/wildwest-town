import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || Date.now().toString(36)),
  },
  plugins: [
    tailwindcss(),
    {
      name: "minify-html",
      apply: "build",
      transformIndexHtml: (html: string) =>
        html
          .replace(/<!--[\s\S]*?-->/g, "")
          .replace(/>\s+</g, "><")
          .replace(/\s{2,}/g, " ")
          .trim(),
    },
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    target: "es2022",
    minify: true,
    cssMinify: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/@dimforge/rapier3d")) return "rapier";
          if (id.includes("node_modules/@recast-navigation")) return "recast";
          if (id.includes("node_modules/postprocessing")) return "postprocessing";
          if (id.includes("node_modules/three.quarks")) return "quarks";
          if (id.includes("node_modules/howler")) return "howler";
          if (id.includes("node_modules/lucide")) return "lucide";
          if (id.includes("node_modules/three/addons")) return "three-addons";
          if (id.includes("node_modules/three")) return "three-core";
        },
      },
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});
