import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BUMP_KEYWORDS = new Set(["patch", "minor", "major", "prepatch", "preminor", "premajor", "prerelease"]);

function usage() {
  console.error("Usage: npm run version:bump -- <patch|minor|major|x.y.z> [--dry-run]");
  process.exit(1);
}

function computeNextVersion(current, target) {
  if (SEMVER_RE.test(target)) return target;
  const match = current.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) throw new Error(`Invalid current version: ${current}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (target === "major") return `${major + 1}.0.0`;
  if (target === "minor") return `${major}.${minor + 1}.0`;
  if (target === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unsupported version argument: ${target}`);
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const target = args.find((arg) => !arg.startsWith("-"));
if (!target || (!SEMVER_RE.test(target) && !BUMP_KEYWORDS.has(target))) {
  usage();
}

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const versions = JSON.parse(readFileSync("versions.json", "utf8"));

if (dryRun) {
  const nextVersion = BUMP_KEYWORDS.has(target) && !["patch", "minor", "major"].includes(target)
    ? `<npm ${target} from ${pkg.version}>`
    : computeNextVersion(pkg.version, target);
  console.log(`[dry-run] package.json: ${pkg.version} -> ${nextVersion}`);
  console.log(`[dry-run] manifest.json: ${manifest.version} -> ${nextVersion}`);
  console.log(`[dry-run] versions.json[${nextVersion}] = ${manifest.minAppVersion}`);
  process.exit(0);
}

// 1. Update package.json and package-lock.json consistently via npm
execFileSync("npm", ["version", target, "--no-git-tag-version"], { stdio: "inherit" });

// 2. Read the exact resulting version from package.json and sync manifest.json + versions.json
const updatedPkg = JSON.parse(readFileSync("package.json", "utf8"));
const nextVersion = updatedPkg.version;
if (!SEMVER_RE.test(nextVersion)) {
  throw new Error(`Unexpected version written to package.json: ${nextVersion}`);
}

manifest.version = nextVersion;
writeFileSync("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

versions[nextVersion] = manifest.minAppVersion;
writeFileSync("versions.json", `${JSON.stringify(versions, null, 2)}\n`, "utf8");

console.log(`\nSynced version to ${nextVersion} (minAppVersion: ${manifest.minAppVersion}):`);
console.log("  - package.json & package-lock.json");
console.log("  - manifest.json");
console.log("  - versions.json");
console.log("\nNext steps to publish (triggers GitHub Release -> BRAT & Obsidian auto-update):");
console.log(`  1. Add a "## ${nextVersion}" section to CHANGELOG.md`);
console.log("  2. Run: npm test && npm run lint && npm run build");
console.log(`  3. Commit and push tag (no "v" prefix):`);
console.log(`     git add package.json package-lock.json manifest.json versions.json CHANGELOG.md`);
console.log(`     git commit -m "chore(release): ${nextVersion}"`);
console.log(`     git tag -a ${nextVersion} -m "${nextVersion}"`);
console.log(`     git push origin main --follow-tags`);
