#!/usr/bin/env bash
# Stage everything a Kaggle notebook needs into exports/kaggle/neuralgtr-mini/:
# the code (no .git, no weights), the tokenizer, and the prepared pretrain + SFT data.
# Upload that folder as a PRIVATE Kaggle dataset (see docs/compute/kaggle.md).
set -euo pipefail
cd "$(dirname "$0")/../.."
out=exports/kaggle/neuralgtr-mini
rm -rf "$out" && mkdir -p "$out"
git archive --format=tar.gz -o "$out/code.tar.gz" HEAD
cp -R tokenizers/gtr-1-32k "$out/tokenizer"
cp -R data/gtr-1-32k "$out/data"
cp -R data/gtr-1-32k-sft "$out/data-sft"
cat > "$out/dataset-metadata.json" <<JSON
{"title": "neuralgtr-mini", "id": "${KAGGLE_USERNAME:-YOUR_KAGGLE_USERNAME}/neuralgtr-mini", "licenses": [{"name": "other"}]}
JSON
du -sh "$out"
echo "Next: kaggle datasets create -p $out --dir-mode zip   (private by default)"
