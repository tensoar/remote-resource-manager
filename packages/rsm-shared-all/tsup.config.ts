import { defineConfig } from "tsup";

export default defineConfig({
    entry: ["src/index.ts"],
    format: ["esm"],
    dts: false,
    outDir: "dist",
    clean: true,
    target: "ES2023"
})