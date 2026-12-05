# Releasing

Releases are published by GitHub Actions ([release.yml](../.github/workflows/release.yml)) when a
version tag is pushed. A release publishes:

- Docker images to `ghcr.io/joeferner/redis-commander` (tags `<version>`, `<major.minor>`, `<major>`
  and `latest`; prereleases only get `<version>`)
- the npm package `redis-commander`, with
  [trusted publishing](https://docs.npmjs.com/trusted-publishers) and provenance (no npm token is stored)
- a GitHub Release, with the version's `CHANGELOG.md` section as release notes

## Steps

1. Open a release PR against `master`:
   - set the version: `npm version --no-git-tag-version <version>` (updates `package.json` and
     `package-lock.json`)
   - in `CHANGELOG.md`, rename `## Next Version` to `## Version <version>` and add a new empty
     `## Next Version` above it
   - regenerate the SBOM: `npm run sbom`
2. Merge the PR once CI passes.
3. Tag the merge commit and push the tag:
   ```bash
   git checkout master && git pull
   git tag v<version>
   git push origin v<version>
   ```
4. Watch the "Release" workflow in the Actions tab. It fails before publishing anything if the tag
   does not match `package.json`, the tests fail, or `CHANGELOG.md` has no section for the version.

Versions with a suffix, such as `1.0.0-beta.1`, are published as prereleases: npm dist-tag `next`,
a GitHub prerelease, and no change to the `latest` Docker tag.

## One-time setup

npm trusted publishing must be configured by a package owner on npmjs.com, under the package's
Settings → Trusted publishing → GitHub Actions:

| Field             | Value                         |
|-------------------|-------------------------------|
| Organization/user | `joeferner`                   |
| Repository        | `redis-commander`             |
| Workflow filename | `release.yml`                 |
| Environment       | (leave empty)                 |
| Allowed actions   | check **Allow npm publish**   |

"Allow npm publish" is required: without it the trusted publisher may only run `npm stage publish`,
and the workflow's `npm publish` fails with `E403 ... OIDC permission denied for this action`.

### Recovering from a failed release

If a job fails after the Docker images were pushed (for example the npm publish), fix the cause and
re-run only the failed jobs from the run's page in the Actions tab, or with
`gh run rerun <run-id> --failed`. This works for fixes outside the repository, such as the npm
settings above. A re-run uses the code and workflow of the tagged commit, so if the fix needs a
change in the repository, release it as a new patch version instead of moving the tag: Docker images
for the tag may already be published.

After a successful publish, npm may take a few minutes before the new version shows up in
`npm view redis-commander`.
