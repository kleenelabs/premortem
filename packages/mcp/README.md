# premortem MCP server

Lets an AI assistant (Claude Code, Claude Desktop, any MCP client) simulate a Mina zkApp transaction against the **real, current state** of mainnet or devnet before it is sent, and explain why it would fail.

## Add it to Claude Code

```sh
pnpm install && pnpm build                       # once, in this repository
claude mcp add premortem -- node /absolute/path/to/premortem/packages/mcp/bin/premortem-mcp.js
```

Then ask, for example: *"Why would this transaction fail on devnet? `<paste tx.toJSON()>`"* or *"Simulate transaction `5Jtg…` on mainnet."*

Node `>= 22.19.5`. The server speaks MCP over stdio and writes nothing else to stdout.

## Tools

| Tool | Input | Returns |
|---|---|---|
| `simulate_transaction` | `transaction` (the output of `tx.toJSON()`) **or** `hash`, and `network` (`mainnet` or `devnet`) | A report: verdict, each failure with expected vs actual, likely cause and fix, what would change, everything that was changed on the ledger copy, assumptions and limitations. The full result is in `structuredContent`. |
| `explain_failure` | `code` (any spelling, e.g. `Account_app_state_precondition_unsatisfied`) | What the Mina failure code means, the usual cause and the fix. Works without a transaction, for a code copied from a node, an explorer or a log. |
| `get_transaction` | `hash`, `network` | The transaction as JSON (same format as `tx.toJSON()`), and whether it is pending or in which block, and the failure the chain recorded. |

All three are read-only: they never send anything to the network and never change anything.

### What the answers mean

- **A failing transaction is a result, not an error.** `isError` is only set when the tool itself could not do its job (bad input, node unreachable, hash not found, internal error). The reason is in the text.
- **"NO VERDICT" is never a success.** It means premortem cannot judge the transaction (for example a custom token whose owner is not in it). The report says so in its first line.
- **Proofs and signatures are not verified.** The report always says what was assumed and what was changed on the ledger copy.
- **A hash that is already in a block is replayed against today's state**, so it fails for reasons that come from having been applied. The report says this too.
- **Hashes only reach about 14 hours back** (the node pool and the blocks a public node still holds). Older transactions are reported as not found; paste the JSON instead.

## Safety

The caller is a language model, which can be talked into things. So the server only talks to **mainnet** and **devnet** by default. A custom node URL is refused unless the owner of the server sets `PREMORTEM_MCP_ALLOW_CUSTOM_URL=1` in its environment. Input is capped at 1 MB.
