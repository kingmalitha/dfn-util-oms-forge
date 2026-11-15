// Sets the app version in package.json, src-tauri/tauri.conf.json and src-tauri/Cargo.toml.
// Usage: pnpm release:bump 0.2.0   (then commit, tag v0.2.0 and push the tag)
import { readFileSync, writeFileSync } from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(v ?? "")) {
  console.error("Usage: pnpm release:bump <x.y.z>");
  process.exit(1);
}

const json = (file) => {
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${v}$2`));
};
json("package.json");
json("src-tauri/tauri.conf.json");

const cargo = "src-tauri/Cargo.toml";
writeFileSync(cargo, readFileSync(cargo, "utf8").replace(/^(version\s*=\s*")[^"]+(")/m, `$1${v}$2`));

console.log(`Version set to ${v}. Next: commit, then git tag v${v} && git push origin v${v}`);
