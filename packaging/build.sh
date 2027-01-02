#!/usr/bin/env bash
# Build the .deb and .rpm into packaging/dist/. The package runs exactly the images with IMAGE_TAG.
# Usage: packaging/build.sh VERSION [RELEASE] [IMAGE_TAG]     e.g. 2.11.0 1
set -euo pipefail
cd "$(dirname "$0")/.."
export PKG_VERSION=$1 PKG_RELEASE=${2:-1}
mkdir -p packaging/dist
printf '%s\n' "${3:-$1}" >packaging/dist/version
for kind in deb rpm; do nfpm package -f packaging/nfpm.yaml -p "$kind" -t packaging/dist/; done
ls -l packaging/dist
