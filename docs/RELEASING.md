# Releasing FastViz

FastViz follows the standard Obsidian plugin release format (`main.js`, `manifest.json`, and `styles.css` attached to a GitHub Release whose tag matches `manifest.json`'s `version` with **no `v` prefix**).

Once published on GitHub, updates are delivered automatically to users via:
- **BRAT** (Beta Reviewers Auto-update Tester) — immediately after the repository is public and at least one non-draft Release is published.
- **Obsidian Community Plugins** — natively via **Settings → Community plugins → Check for updates** once submitted to `obsidianmd/obsidian-releases`.

## Publish a new version

1. Bump versions across `package.json`, `package-lock.json`, `manifest.json`, and `versions.json` in one step:

   ```sh
   npm run version:bump -- patch      # or minor / major / 0.2.0 / 0.2.0-beta.1
   ```

2. Add a matching `## <version>` section to `CHANGELOG.md` (the release workflow automatically extracts this section as the GitHub Release notes).
3. Verify locally:

   ```sh
   npm test && npm run lint && npm run build
   ```

4. Commit and push an annotated tag matching `manifest.json`'s `version` (never prefix with `v`):

   ```sh
   git add package.json package-lock.json manifest.json versions.json CHANGELOG.md
   git commit -m "chore(release): 0.1.1"
   git tag -a 0.1.1 -m "0.1.1"
   git push origin main --follow-tags
   ```

5. GitHub Actions (`.github/workflows/release.yml`) automatically verifies version consistency, runs `npm test`, `npm run lint`, and `npm run build`, and publishes the GitHub Release with `main.js`, `manifest.json`, and `styles.css`.
   - Stable tags (`x.y.z`) publish directly so BRAT and Obsidian Community Plugins detect the update immediately.
   - Prerelease tags containing `-` (e.g., `0.2.0-beta.1`) are marked as GitHub Pre-releases automatically.

> Requires repository Settings → Actions → General → Workflow permissions to allow **Read and write permissions** (already requested via `permissions: contents: write` in `release.yml`).

## Submit to the Obsidian Community Plugin Directory

Before opening a PR to [`obsidianmd/obsidian-releases`](https://github.com/obsidianmd/obsidian-releases):

1. Add a `LICENSE` file (e.g., MIT) at the repository root and make the repository public.
2. Publish at least one non-draft GitHub Release using the workflow above (confirm `main.js`, `manifest.json`, and `styles.css` are attached to the release).
3. Double-check `manifest.json` against the [Obsidian plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines) (optional: add `"authorUrl": "https://github.com/LieuxC"`).
4. Fork `obsidianmd/obsidian-releases`, append the entry below to the end of `community-plugins.json`, and open a Pull Request:

   ```json
   {
     "id": "fastviz",
     "name": "FastViz",
     "author": "LieuxC",
     "description": "Interactive 2D/3D math plots, sandboxed HTML demos, and pipeline schedules.",
     "repo": "LieuxC/obsidian-fastviz"
   }
   ```
