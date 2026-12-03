import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Look spike only: builds spike/index.html into one dist-spike/index.html that opens from a file.
export default defineConfig({
    root: "spike",
    base: "./",
    plugins: [viteSingleFile()],
    build: { target: "es2022", outDir: "../dist-spike", emptyOutDir: true },
});
