#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

cover_file=$(mktemp)
trap 'rm -f "$cover_file"' EXIT

echo "🧪 Running backend test suite with race detector and coverage..."
test_output=$(go test -v -race -cover -coverprofile="$cover_file" ./internal/...) || { echo "$test_output"; exit 1; }
echo "$test_output"

echo "📊 Verifying 100% statement coverage across all packages..."
if ! echo "$test_output" | awk '
/^ok[ \t]+/ && /coverage:/ {
  count++
  for (i=1; i<=NF; i++) {
    if ($i == "coverage:") {
      pct = $(i+1)
      if (pct != "100.0%") {
        print "❌ Coverage failure: " $0
        fail = 1
      }
    }
  }
}
END {
  if (count < 17) {
    print "❌ Expected 17 packages, only verified " count
    exit 1
  }
  if (fail) {
    print "❌ Not all backend packages reached 100.0% statement coverage!"
    exit 1
  }
  print "✅ All " count " backend packages reached 100.0% statement coverage!"
}'; then
  echo "🔎 Uncovered functions:"
  go tool cover -func="$cover_file" | grep -v "100.0%" | grep -v "^total:" || true
  echo "🔎 Uncovered blocks:"
  awk 'NR>1 && $3==0 {print}' "$cover_file" || true
  exit 1
fi
