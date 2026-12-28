# Shipping changes

The owner's copy of the extension updates itself from `main` (see `update.sh`), so a change reaches them only when it is on `main`.

- Bump `version` in `manifest.json` with every change. The extension reloads itself only when the version differs.
- Test first: whatever is on `main` runs in their browser about a minute later.
