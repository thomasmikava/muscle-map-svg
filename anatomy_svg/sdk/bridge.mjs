import {readFileSync} from "node:fs";
import {parseView} from "./index.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const command = process.argv[2];
  if (command === "render") process.stdout.write(parseView(input.view).render(input.config));
  else throw new TypeError("Expected render");
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
