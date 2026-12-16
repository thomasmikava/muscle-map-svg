import {readFile, writeFile} from "node:fs/promises";
import {gzipSync} from "node:zlib";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";

const local = file => new URL(file, import.meta.url);
const dir = local("../views/");
const presets = JSON.parse(await readFile(local("../anatomy_svg/assets/view-presets.json"), "utf8"));
const names = ["female", "male"].flatMap(sex => presets.map(preset => sex + "-" + preset.id + ".json"));
const views = Object.fromEntries(await Promise.all(names.map(async name => [
  name.slice(0, -5), gzipSync(await readFile(new URL(name, dir)), {level: 9}).toString("base64"),
])));
const result = await build({
  entryPoints: [fileURLToPath(local("../examples/viewer.mjs"))],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  supported: {"inline-script": true},
  write: false,
});
const template = await readFile(local("./anatomy-studio.html"), "utf8");
const html = template.replace("@@VIEW_DATA@@", () => JSON.stringify({presets, views}))
  .replace("@@STUDIO_JS@@", () => result.outputFiles[0].text);
await writeFile(local("../examples/viewer.html"), html);
console.log("Built examples/viewer.html with " + names.length + " embedded views");
