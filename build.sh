#!/bin/bash -x

set -e

make build-full

if [[ "$1" = "--deploy" ]]; then
    ./deploy.sh
fi
