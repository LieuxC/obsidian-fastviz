# Releasing FastViz

FastViz uses the Obsidian plugin release assets `main.js`, `manifest.json`, and `styles.css`. The release workflow builds `main.js` from source and creates a draft GitHub release when a tag is pushed.

## Prepare a release

1. Update `version` in `manifest.json` and `package.json` to the same `x.y.z` value.
2. Add that version and the minimum supported Obsidian version to `versions.json`.
3. Add a matching section to `CHANGELOG.md`.
4. Run `npm run build` and `npm run lint`.
5. Commit the changes, then create and push an annotated tag matching the manifest version. For example:

   ```sh
   git tag -a 0.1.0 -m "0.1.0"
   git push origin 0.1.0
   ```

6. Review the draft release and publish it when the release is ready.

The release workflow requires GitHub Actions to have read and write access to repository contents. Add a `LICENSE` selected by the project owner before making this repository public or submitting it to the Obsidian Community directory.

