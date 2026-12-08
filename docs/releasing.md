# Releasing

Releases are published by GitHub Actions ([release.yml](../.github/workflows/release.yml)) when a
version tag is pushed. A release publishes:

- Docker images to `ghcr.io/joeferner/redis-commander` (tags `<version>`, `<major.minor>`, `<major>`
  and `latest`; prereleases only get `<version>`), with SBOM and provenance attestations. `latest` moves only
  with releases: pushes to `master` publish the `master` tag
- the npm package `redis-commander` (`packages/server`, with `README.md` and `LICENSE` of the root copied in), with
  [trusted publishing](https://docs.npmjs.com/trusted-publishers) and provenance (no npm token is stored)
- a GitHub Release, with the version's `CHANGELOG.md` section as release notes and the SBOM of the npm
  package attached (`redis-commander-<version>.cdx.json`)
- the Helm chart ([helm-publish.yml](../.github/workflows/helm-publish.yml)), with the release version
  as chart version and app version, so it deploys the image of the same version:
  - as OCI artifact `oci://ghcr.io/joeferner/charts/redis-commander`
  - as `.tgz` attached to the GitHub Release
  - in the helm repo index `index.yaml` on the `gh-pages` branch (`https://joeferner.github.io/redis-commander/`),
    whose entries point to the `.tgz` of the GitHub Release

  Afterwards its "Verify published chart" job pulls the chart as users do (`helm pull oci://...` and
  `helm repo add`), checks chart version, app version and image tag and renders it
  ([chart-release-check.sh](../.github/chart-release-check.sh)).

## Steps

1. Open a release PR against `master`:
   - set the version of the npm package: `npm version --no-git-tag-version <version> --workspace packages/server`
     (updates `packages/server/package.json` and `package-lock.json`; the root `package.json` is the
     private workspace root and has no version)
   - in `CHANGELOG.md`, rename `## Next Version` to `## Version <version>` and add a new empty
     `## Next Version` above it
2. Merge the PR once CI passes.
3. Tag the merge commit and push the tag:
   ```bash
   git checkout master && git pull
   git tag v<version>
   git push origin v<version>
   ```
4. Watch the "Release" workflow in the Actions tab. It fails before publishing anything if the tag
   does not match `packages/server/package.json`, the tests fail, or `CHANGELOG.md` has no section for the version.

Versions with a suffix, such as `1.0.0-beta.1`, are published as prereleases: npm dist-tag `next`,
a GitHub prerelease, and no change to the `latest` Docker tag. Helm only installs prerelease charts
when asked for them with `--devel` or `--version`.

## SBOM and provenance

- **npm package:** `npm run sbom` writes `sbom.cdx.json` (CycloneDX JSON, not committed): the runtime
  dependencies of `packages/server`, without dev and optional dependencies, with `redis-commander` as main
  component. The release workflow attaches it to the GitHub Release as `redis-commander-<version>.cdx.json`;
  CI generates it on every run so a broken SBOM does not show up only at release time. The npm package itself
  is published with npm provenance.
- **Docker images:** buildx adds an SBOM (packages of the base image and `node_modules`) and SLSA provenance
  (`mode=max`: commit, workflow, build parameters) as attestations to every image pushed. Show them with:
  ```bash
  docker buildx imagetools inspect ghcr.io/joeferner/redis-commander:<version> --format '{{ json .SBOM }}'
  docker buildx imagetools inspect ghcr.io/joeferner/redis-commander:<version> --format '{{ json .Provenance }}'
  ```
  The attestations are stored as extra manifests of the image index; registries and tools that do not know
  them list them as platform `unknown/unknown`.

## One-time setup

npm trusted publishing must be configured by a package owner on npmjs.com, under the package's
Settings → Trusted publishing → GitHub Actions:

| Field             | Value                       |
| ----------------- | --------------------------- |
| Organization/user | `joeferner`                 |
| Repository        | `redis-commander`           |
| Workflow filename | `release.yml`               |
| Environment       | (leave empty)               |
| Allowed actions   | check **Allow npm publish** |

"Allow npm publish" is required: without it the trusted publisher may only run `npm stage publish`,
and the workflow's `npm publish` fails with `E403 ... OIDC permission denied for this action`.

The Helm chart package on ghcr.io (`charts/redis-commander`) is private when it is first created.
After the first release that publishes it, set it to public once: on GitHub, Packages →
`charts/redis-commander` → Package settings → Change visibility.

### Recovering from a failed release

If a job fails after the Docker images were pushed (for example the npm publish), fix the cause and
re-run only the failed jobs from the run's page in the Actions tab, or with
`gh run rerun <run-id> --failed`. This works for fixes outside the repository, such as the npm
settings above. A re-run uses the code and workflow of the tagged commit, so if the fix needs a
change in the repository, release it as a new patch version instead of moving the tag: Docker images
for the tag may already be published.

If only the Helm chart failed, re-run the failed "Helm chart" job, or run the "Publish Helm chart"
workflow manually with the release tag. All of its steps can be repeated: an already published OCI
version is kept, the release asset and the index entry are replaced.
If only the "Verify published chart" job failed because GitHub Pages had not deployed the new
`index.yaml` within 10 minutes, re-run that job.

After a successful publish, npm may take a few minutes before the new version shows up in
`npm view redis-commander`.
