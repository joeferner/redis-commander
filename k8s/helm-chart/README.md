# Basic Helm Chart for Redis-Commander

For a description see file [README.md](redis-commander/README.md) inside the chart directory.

## Helm chart documentations

The README files are auto-generated with helm-docs [1] from the gotmpl file and the documentation
of each possible value within the values.yml.
The most easy way to update Helm-chart documentation is to call the script used by the GitHub action
to validate the documentation: `.github/helm-docs.sh`. This script downloads helm-docs and run it against
the chart directory updating helm documentation files as needed.

## Helm chart values.yml schema validation

To validate the data provided to the helm chart within the `values.yml` file a JSON schema file is provided.
Helm automatically uses this file to check the input for invalid or missing values. This file must be
updated manually if new values are added to the helm chart.

More information about this file and how write it can be found on the Helm docs [2]. A good introduction
write-up can be found in the following blog post from Austin Dewey [3]

[1] https://github.com/norwoodj/helm-docs
[2] https://helm.sh/docs/topics/charts/#schema-files
[3] https://austindewey.com/2020/06/13/helm-tricks-input-validation-with-values-schema-json/

## Tests

The GitHub action `.github/workflows/chart-test.yml` checks the chart on every change: (the devcontainer has helm, kubeconform
and helm-docs to run them locally):

* `ct lint` (chart-testing): helm lint, yamllint and the values schema - locally: `npm run helm-lint` (docker)
* the README files are up to date: `.github/helm-docs.sh`
* the rendered templates are valid for the supported Kubernetes versions, rendered with several value sets:
  `.github/kubeconform.sh` - locally: `npm run helm-test`
* the chart is installed with a Redis on kind clusters and checked with `.github/chart-install-check.sh`:
  healthcheck, connection to Redis and `helm test`

After each release `.github/workflows/helm-publish.yml` pulls the published chart from the OCI registry and the
helm repo and checks it: `.github/chart-release-check.sh <version> ghcr.io/joeferner/charts https://joeferner.github.io/redis-commander/`
