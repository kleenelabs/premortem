# premortem CLI

Simulate a Mina zkApp transaction against the **real, current chain state** before you send it, and get a plain-language reason if it would fail.

```
$ premortem check tx.json --network devnet

✗ FAILED  This transaction would be rejected (1 problem).

✗ Account_app_state_precondition_unsatisfied
  AU #1 (B62qkA…G82U) expected appState[0] to be 11, but the chain has 55.

  expected    appState[0] = 11
  actual      appState[0] = 55
  likely cause
    Another transaction may have changed this account after you built your transaction. ...
  fix
    Rebuild the transaction against the current chain state, or relax the precondition.
```

`tx.json` is the output of `tx.toJSON()` (o1js `3.1.0`). Node `>= 22.19.5`.

## Usage

```
premortem check <file|-> --network <mainnet|devnet|url> [--json] [--verbose] [--no-color]
premortem check --hash <tx hash> --network mainnet     # or: premortem check <tx hash> --network mainnet
```

| Option | |
|---|---|
| `-n, --network` | `mainnet`, `devnet`, or a GraphQL endpoint URL. **Required.** Endpoints for the names live in `config/networks.json`. |
| `--json` | One JSON document on stdout instead of text. |
| `-v, --verbose` | Also show pre-flight checks, before/after of every normalization, and every changed field. |
| `--no-color` | No colors. Colors are also off when stdout is not a terminal or `NO_COLOR` is set. |
| `<file>` = `-` | Read the transaction from stdin. |
| `--hash <hash>` | Load the transaction by its hash from the node (its pending pool, then the blocks it still holds, about 14 hours). A transaction that is already in a block is replayed against today's state and the report says so. |

## Exit codes

| Code | Meaning |
|---|---|
| `0` | The transaction would succeed. |
| `1` | The transaction would fail. The reason is printed. |
| `2` | **Tool error, or no verdict.** Bad input, unreachable network, or a transaction premortem cannot judge (`unsupported`, e.g. a custom token whose owner does not take part in the transaction). |

In CI, treat `2` like `1`. "I could not tell" must never turn a pipeline green.

## `--json`

Every outcome, including errors, is one envelope on stdout (errors are **not** printed to stderr in this mode):

```jsonc
{
  "schemaVersion": 1,
  "status": "success" | "failed" | "unsupported" | "error",
  "exitCode": 0 | 1 | 2,
  "result": { /* SimulationResult, see packages/core/src/types.ts, null when status is "error" */ },
  "error":  { "kind": "usage" | "input" | "invalid-input" | "network" | "internal", "message": "..." } // null unless "error"
}
```

`result` contains `failures` (code, explanation, expected/actual, likely cause, fix, `cancelledAccountUpdates`), `accountUpdates`, `diff`, `preflight`, `normalizations`, `assumptions`, `limitations` and `meta`.

## What the result tells you about itself

premortem does not hide anything it did or assumed. Every report lists:

- **Changed on the ledger copy** (`normalizations`): the real keys are swapped for throwaway keys (the Mina ledger verifies signatures, so the transaction is re-signed), the fee payer nonce is replaced, and nonce / actionState / provedState / receiptChainHash preconditions are checked by premortem itself and then removed on the copy. Each entry says whether the original value was checked in pre-flight.
- **Assumptions**: proofs and signatures are **not** verified.
- **Limitations**: anything that may make the result incomplete, e.g. the mirrored account could not be made identical to the chain.

## CI

See [`examples/github-actions/premortem.yml`](../../examples/github-actions/premortem.yml). `examples/github-actions/run-locally.sh <tx.json> <network>` runs the same step on your machine.

## Known limits

Custom tokens work when the token's owner account takes part in the transaction and its parent is the default token (the usual case); other custom-token transactions return `unsupported` (exit 2). Only plain accounts were verified against the live network so far; fee payer `validUntil` and transaction size limits are not checked. See `steps.md`.
