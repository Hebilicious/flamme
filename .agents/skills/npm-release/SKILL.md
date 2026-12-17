---
name: npm-release
description: |
  Releases and publishes the npm packages of Flamme (`@flamme-graphql/*`): Kazix change notes and release pull requests (`kazix.pkl`), the `.github/workflows/release.yaml` workflow, npm Trusted Publishing (OIDC) and SLSA provenance, adding a new npm package, fixing a failed publish, and handling npm 2FA with `npm-totp`. Use when releasing, when a release workflow fails, when adding or bootstrapping an npm package, when checking a trusted publisher, or when editing `kazix.pkl` or `.github/workflows/release.yaml`.
---

# npm releases

Flamme publishes its npm packages under the `@flamme-graphql/*` scope (currently
transitioning from `@flamme/*`). **Kazix** (`kazix.pkl`, `.kazix/notes/*.json`,
and `Hebilicious/kazix@v1` with `kazix-app` OIDC) manages versions, changelogs,
and release pull requests. The release workflow `.github/workflows/release.yaml`
publishes packages to npm with **npm Trusted Publishing (OIDC)** and **SLSA
provenance** (`id-token: write`). It uses no npm token in CI.

## Rules

- Only `.github/workflows/release.yaml` publishes a real version. Never publish
  a real version from a developer machine: a local publish has no SLSA
  provenance, and npm never accepts that version number again even after an
  unpublish. The only local publish is the empty `0.0.0` placeholder that
  reserves a new package name before configuring its trusted publisher (see
  [Add an npm package](#add-an-npm-package)).
- Never put an npm token in GitHub Actions secrets or workflow files. Trusted
  publishing replaces the token.
- Never edit published versions or `CHANGELOG.md` by hand. Record changes in
  `.kazix/notes/*.json` with `kazix note add` and let Kazix update manifests and
  changelogs on the release pull request.
- A release is done only when every released package has its new version on npm
  with verified SLSA provenance and CI is green on `main` and all release
  workflows.

## Release flow

1. **Change notes on feature/fix PRs.** When a PR changes a published package,
   add a Kazix change note and validate it before review:

   ```sh
   kazix note add --name <slug> --kind <feature|fix|improvement|internal> --summary "<summary>" --changes <pkg>:<patch|minor|major>
   kazix check
   kazix release plan
   ```

   Unversioned or tooling-only notes (`tooling` package) fold into `### Internal`
   on the next package release and never trigger a release alone.

2. **Kazix release PR on push to `main`.** Each push to `main` runs the
   `version` job in `.github/workflows/release.yaml`, invoking
   `Hebilicious/kazix@v1` (`command: ci release-pr`,
   `oidc-url: https://kazix-app.hebilicious.workers.dev`). When pending notes
   exist, Kazix opens or updates the `kazix-release/main` pull request
   (`has_pending == 'true'`) using a short-lived installation token exchanged via
   OIDC (so GitHub runs CI on the release PR with zero per-repo secrets).
   Never update `kazix-release/main` by hand.

3. **Merge the release PR.** Once every check on the release PR passes and the
   release is authorized, squash-merge it (`gh pr merge <number> --squash`) and
   fast-forward the main checkout (`git -C <main-worktree> pull --ff-only origin main`).

4. **Publish from `main`.** The push of the merged release PR triggers
   `.github/workflows/release.yaml` again. With no pending notes left
   (`has_pending == 'false'`), the publish job runs:
   - checks release metadata consistency,
   - runs the tarball pack-and-install smoke test against the built packages,
   - publishes each package whose version is not yet on npm idempotently via
     npm Trusted Publishing (OIDC + provenance).

5. **Verify provenance and CI:**

   ```sh
   gh run list --workflow release.yaml --limit 5
   npm view @flamme-graphql/<package>@<version> dist.attestations.provenance.predicateType
   ```

   The second command prints `https://slsa.dev/provenance/v1` for each published
   package (npm may take a few minutes to surface a newly published version).

## Build and tarball verification

- Every published package includes the repository `LICENSE`, builds cleanly into
  its published artifacts, and declares every runtime import in `dependencies`,
  `peerDependencies`, or `optionalDependencies` (no unlisted imports in `dist/`
  and no leaked workspace-only imports).
- The tarball smoke check packs every publishable package, installs the
  tarballs into a clean isolated directory, type-checks imports with strict
  declarations, and executes a runtime smoke check so packages are verified in
  the exact form npm delivers.

## Add an npm package

npm accepts a trusted publisher only for a package that already exists on the
registry (`npm trust github` returns `404` for an unpublished name). Bootstrap
each new package once before its first CI release:

1. Register the package in `kazix.pkl`, `pnpm-workspace.yaml`,
   `.moon/workspace.yml`, and the tarball smoke check. Ensure `package.json`
   includes `license: "MIT"`, `repository`, accurate `files` / `exports` /
   `peerDependencies`, and copies or includes the repository `LICENSE`.
2. Publish an empty `0.0.0` placeholder with no library code to reserve the
   name, then register `.github/workflows/release.yaml` as its trusted
   publisher:

   ```sh
   name=@flamme-graphql/<package>
   dir=$(mktemp -d)
   cat > "$dir/package.json" <<EOF
   {
     "name": "$name",
     "version": "0.0.0",
     "description": "Placeholder reserving the package name. Releases are published by Hebilicious/flamme CI.",
     "license": "MIT",
     "repository": { "type": "git", "url": "git+https://github.com/Hebilicious/flamme.git" }
   }
   EOF
   printf '# %s\n\nPlaceholder package. Install a later version.\n' "$name" > "$dir/README.md"
   npm-totp exec -- npm publish "$dir" --access public
   npm-totp exec -- npm trust github "$name" --repo Hebilicious/flamme --file release.yaml --allow-publish --yes
   rm -rf "$dir"
   ```

3. npm validates a trusted publisher on its first CI publish. An unvalidated
   trusted publisher expires after 48 hours; reserve the name within 48 hours of
   the first release, or re-run `npm trust github` if it expired.

## Check a trusted publisher

- On npmjs.com: open `https://www.npmjs.com/package/<package>/access` under
  **Trusted Publisher**. Confirm GitHub Actions, owner `Hebilicious`, repository
  `flamme`, workflow `release.yaml`, no environment, publishing allowed.
- With the CLI: `npm-totp exec -- npm trust list <package>`.
- If missing or expired, add it again with
  `npm-totp exec -- npm trust github <package> --repo Hebilicious/flamme --file release.yaml --allow-publish --yes`.

## Fix a failed npm release

1. Read the failure log: `gh run view <run id> --log-failed`.
2. `ENEEDAUTH` or `404` during publish means the package is not reserved on npm
   or its trusted publisher is missing/expired. Bootstrap or re-register the
   trusted publisher (see above).
3. Re-run the failed workflow job (`gh run rerun <run id> --failed`) or trigger a
   manual `workflow_dispatch`. Because publish steps are idempotent, versions
   already on npm are skipped.
4. Never publish missing versions from a developer machine to patch a failed CI
   run. Fix the cause and re-run CI, or ship the fix in the next release.

## npm authentication and 2FA

- Use `npm-totp exec -- npm ...` for CLI commands that require `--otp`
  (`npm publish` for placeholders, `npm trust github`, `npm trust list`). Never
  print TOTP seeds or OTP codes into logs or output.
- For web-based 2FA prompts on `npmjs.com` in an agent browser (`browse`), write
  a short-lived OTP via `npm-totp write-file /home/heb/.cache/tmp/npm-otp.txt`,
  read it inside the browser script, and delete the temp file immediately
  afterward.
