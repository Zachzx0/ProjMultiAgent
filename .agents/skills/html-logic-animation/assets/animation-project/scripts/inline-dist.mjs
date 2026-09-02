import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const configPath = path.join(projectRoot, "animation.config.json");
const animationConfig = JSON.parse(await readFile(configPath, "utf8"));
const distDirectory = resolveDistDirectory(animationConfig.outDir);
const indexPath = path.join(distDirectory, "index.html");

let document = await readFile(indexPath, "utf8");

document = await replaceAsync(
  document,
  /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/gi,
  async (tag, reference) => {
    const source = await readBuildAsset(reference);
    const type = /\btype=["']module["']/i.test(tag) ? ' type="module"' : "";
    return `<script${type}>\n${source.replace(/<\/script/gi, "<\\/script")}\n</script>`;
  },
);

document = await replaceAsync(
  document,
  /<link\b[^>]*>/gi,
  async (tag) => {
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (rel !== "stylesheet") return tag;
    const reference = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (!reference) throw new Error(`Stylesheet link has no href: ${tag}`);
    const source = await readBuildAsset(reference);
    return `<style>\n${source.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  },
);

if (/<script\b[^>]*\bsrc\s*=/i.test(document)) {
  throw new Error("Final HTML still contains a script src reference.");
}
if (/<link\b[^>]*\brel=["'](?:stylesheet|modulepreload|preload)["']/i.test(document)) {
  throw new Error("Final HTML still contains a build asset link.");
}

await writeFile(indexPath, document, "utf8");
await rm(path.join(distDirectory, "assets"), { recursive: true, force: true });

const remaining = await listFiles(distDirectory);
if (remaining.length !== 1 || remaining[0] !== "index.html") {
  throw new Error(`Physical single-file build expected only index.html; found: ${remaining.join(", ")}`);
}

const bytes = Buffer.byteLength(document, "utf8");
console.log(`Inlined build assets into ${indexPath} (${bytes} bytes).`);

function resolveDistDirectory(configuredOutDir) {
  if (typeof configuredOutDir !== "string" || !configuredOutDir.trim()) {
    throw new Error("animation.config.json outDir must be a non-empty string.");
  }
  if (configuredOutDir.includes("\0")) {
    throw new Error("animation.config.json outDir contains a NUL byte.");
  }

  const resolved = path.resolve(projectRoot, configuredOutDir);
  const allowed = [
    path.resolve(projectRoot, "dist"),
    path.resolve(projectRoot, "..", "dist"),
  ];
  const normalize = (value) =>
    process.platform === "win32" ? path.normalize(value).toLowerCase() : path.normalize(value);
  if (!allowed.some((candidate) => normalize(candidate) === normalize(resolved))) {
    throw new Error(
      `Refusing unsafe outDir ${JSON.stringify(configuredOutDir)}; expected ./dist or ../dist.`,
    );
  }
  return resolved;
}

async function readBuildAsset(reference) {
  if (/^(?:https?:)?\/\//i.test(reference)) {
    throw new Error(`Refusing to inline remote asset: ${reference}`);
  }
  const pathname = reference.split(/[?#]/, 1)[0].replace(/^\.\//, "").replace(/^\/+/, "");
  const assetPath = path.resolve(distDirectory, pathname);
  const relative = path.relative(distDirectory, assetPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Build asset escapes dist: ${reference}`);
  }
  return readFile(assetPath, "utf8");
}

async function replaceAsync(input, pattern, replacer) {
  const matches = [...input.matchAll(pattern)];
  if (!matches.length) return input;
  const replacements = await Promise.all(matches.map((match) => replacer(...match)));
  let cursor = 0;
  let output = "";
  matches.forEach((match, index) => {
    output += input.slice(cursor, match.index) + replacements[index];
    cursor = match.index + match[0].length;
  });
  return output + input.slice(cursor);
}

async function listFiles(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(directory, entry.name), relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files.sort();
}
