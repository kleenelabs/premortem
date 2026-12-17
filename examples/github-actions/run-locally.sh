#!/usr/bin/env bash
# Runs the "Simulate" step of premortem.yml on your machine, the way the CI job would.
# Usage: examples/github-actions/run-locally.sh <tx.json> <mainnet|devnet|url>
# Prints what the job would do (pass / fail) and exits with the job's status.
set -uo pipefail
cd "$(dirname "$0")/../.."

TX="${1:?usage: run-locally.sh <tx.json> <network>}"
NET="${2:?usage: run-locally.sh <tx.json> <network>}"
SUMMARY="$(mktemp)"
export GITHUB_STEP_SUMMARY="$SUMMARY"

# --- identical to the workflow step ---------------------------------------------
set +e
node packages/cli/bin/premortem.js check "$TX" --network "$NET" --no-color | tee premortem.txt
code=${PIPESTATUS[0]}
{
  echo '### premortem'
  echo '```'
  cat premortem.txt
  echo '```'
} >> "$GITHUB_STEP_SUMMARY"
# (the workflow does `exit "$code"` here)
# ----------------------------------------------------------------------------------

case "$code" in
  0) echo; echo ">>> job result: PASSED (exit 0, the transaction would succeed)" ;;
  1) echo; echo ">>> job result: FAILED (exit 1, the transaction would fail)" ;;
  *) echo; echo ">>> job result: FAILED (exit $code, tool error or no verdict)" ;;
esac
echo ">>> step summary written: $(wc -l < "$SUMMARY") lines"
rm -f premortem.txt "$SUMMARY"
exit "$code"
