// 元 Build Configuration
import * as esbuild from "esbuild"
import * as fs from "fs"
import * as path from "path"

// Build options
const buildOptions: esbuild.BuildOptions = {
  entryPoints: ["packages/tui/src/index.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outdir: "dist",
  sourcemap: true,
  minify: false,
  keepNames: true,
  banner: {
    js: "#!/usr/bin/env node",
  },
  external: [
    // Node built-ins
    "fs",
    "path",
    "os",
    "child_process",
    "events",
    "url",
    "readline",
    // npm packages
    "openai",
    "@anthropic-ai/sdk",
    "dotenv",
  ],
}

// Development build
export async function devBuild(): Promise<void> {
  const ctx = await esbuild.context(buildOptions)
  await ctx.watch()
  console.log("Watching for changes...")
}

// Production build
export async function prodBuild(): Promise<void> {
  await esbuild.build(buildOptions)
  console.log("Build complete!")
}

// Clean build
export async function cleanBuild(): Promise<void> {
  const distDir = path.join(process.cwd(), "dist")
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true })
  }
  await prodBuild()
}

// Parse command line arguments
const command = process.argv[2]

switch (command) {
  case "dev":
    devBuild()
    break
  case "build":
    prodBuild()
    break
  case "clean":
    cleanBuild()
    break
  default:
    console.log("Usage: bun run build.ts [dev|build|clean]")
    process.exit(1)
}
