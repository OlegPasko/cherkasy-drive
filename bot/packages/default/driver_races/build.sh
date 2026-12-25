#!/bin/sh
# `doctl serverless deploy` runs this in the function's folder before it uploads it: one file with everything index.js needs (.include sends only that)
cd "$(dirname "$0")" && ../../../../node_modules/.bin/rolldown index.js --file bundle.js --format cjs --platform node
