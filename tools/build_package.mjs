import {copyFile, mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {build} from "esbuild";

const presets = JSON.parse(await readFile("anatomy_svg/assets/view-presets.json", "utf8"));
const names = ["male", "female"].flatMap(sex => presets.map(({id}) => sex + "-" + id));
if (!names.every(name => /^[a-z_-]+$/.test(name)) || names.length !== new Set(names).size) {
  throw new Error("Preset names must be unique lowercase identifiers");
}
await rm("dist", {recursive: true, force: true});
await mkdir("dist/views", {recursive: true});
await mkdir("dist/licenses");
for (const file of ["ATTRIBUTION.txt", "LICENSE", "Z-Anatomy-LICENSE.txt"]) {
  await copyFile("anatomy_svg/assets/" + file, "dist/licenses/" + file);
}
for (const name of names) await copyFile("views/" + name + ".json", "dist/views/" + name + ".json");

for (const format of ["esm", "cjs"]) {
  const esm = format === "esm";
  const ext = esm ? ".mjs" : ".cjs";
  const dts = esm ? ".d.mts" : ".d.cts";
  const write = (id, source) => writeFile("dist/" + id + ext, source);
  const declare = (id, source) => writeFile("dist/" + id + dts, source.replaceAll(".mjs", ext));
  // Per-view wrappers keep the 42 large JSON modules out of the core.
  // Literal imports let bundlers split them without runtime filesystem access.
  for (const name of names) {
    const path = "./" + name + ".json";
    const source = esm ?
      'import {createView} from "../core.mjs";\nimport data from "' + path + '" with {type:"json"};\n' :
      '"use strict";\nconst {createView} = require("../core.cjs");\nconst data = require("' + path + '");\n';
    await write("views/" + name, source +
      (esm ? "export " : "") + "function getViewData() { return structuredClone(data); }\n" +
      (esm ? "export " : "") + "function getView() { return createView(data); }\n" +
      (esm ? "" : "exports.getView = getView;\nexports.getViewData = getViewData;\n"));
  }
  const entries = names.map(name => "  " + JSON.stringify(name) + ": " +
    (esm ? '() => import("./views/' + name + '.mjs")' : 'async () => require("./views/' + name + '.cjs")'));
  const index = 'export * from "./core.mjs";\nconst loaders = {\n' + entries.join(",\n") +
    '\n};\nexport const viewNames = Object.freeze(Object.keys(loaders));\n' +
    'function load(name) {\n  if (typeof name !== "string" || !Object.hasOwn(loaders, name)) throw new RangeError("Unknown anatomy view " + String(name));\n  return loaders[name]();\n}\n' +
    'export async function loadView(name) { return (await load(name)).getView(); }\n' +
    'export async function loadViewData(name) { return (await load(name)).getViewData(); }\n';
  await build({entryPoints:["anatomy_svg/sdk/index.mjs"], outfile:"dist/core" + ext,
    format, target:"es2022", bundle:true, platform:"neutral"});
  for (const [id, source] of [["index",index],
    ["react-factory",await readFile("src/react-factory.mjs","utf8")],
    ["react",await readFile("src/react.mjs","utf8")]]) {
    if (esm) await write(id, source);
    else await build({stdin:{contents: source.replaceAll(".mjs", ext)}, outfile:"dist/" + id + ext,
      format, target:"es2022", bundle:false, platform:"neutral"});
  }
  for (const id of ["core","react-factory","react","view"]) {
    await declare(id, await readFile("types/" + id + ".d.ts", "utf8"));
  }
  await declare("index", 'export * from "./core.mjs";\nimport type {AnatomyView, Projection} from "./core.mjs";\n' +
    'export type ViewName = ' + names.map(name => JSON.stringify(name)).join(' | ') + ';\n' +
    'export declare const viewNames: readonly ViewName[];\n' +
    'export declare function loadView(name: string): Promise<AnatomyView>;\n' +
    'export declare function loadViewData(name: string): Promise<Projection>;\n');
}
console.log("Built ESM, CommonJS and declarations for " + names.length + " projections.");
