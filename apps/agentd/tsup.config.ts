import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  clean: true,
  banner: {
    js: 'import { createRequire as __canopyStudioCreateRequire } from "node:module"; const require = __canopyStudioCreateRequire(import.meta.url);',
  },
  external: ["node:sqlite"],
  noExternal: [/.*/],
});
