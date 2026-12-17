// Records a real mainnet zkApp transaction and everything the node answered while simulating it, so the
// result can be replayed offline. Usage: npx tsx packages/core/test/fixtures/real/record.ts <outfile> [hash]
// (without a hash it takes the first zkApp command in the node's recent blocks)
import { writeFileSync } from 'node:fs';
import { simulate, transactionFromGraphql, resolveEndpoints } from '../../../src/index.js';

const out = process.argv[2]!;
const wanted = process.argv[3];
const endpoint = resolveEndpoints('mainnet')[0]!;

const R = '{ lower upper }';
const NET = `snarkedLedgerHash blockchainLength ${R} minWindowDensity ${R} totalCurrency ${R} globalSlotSinceGenesis ${R} stakingEpochData { ledger { hash totalCurrency ${R} } seed startCheckpoint lockCheckpoint epochLength ${R} } nextEpochData { ledger { hash totalCurrency ${R} } seed startCheckpoint lockCheckpoint epochLength ${R} }`;
const ACC = `balance ${R} nonce ${R} receiptChainHash delegate state actionState provedState isNew`;
const PERM = 'editState send receive access setDelegate setPermissions setVerificationKey { auth txnVersion } setZkappUri editActionState setTokenSymbol incrementNonce setVotingFor setTiming';
const BODY = `publicKey tokenId update { appState delegate verificationKey { data hash } permissions { ${PERM} } zkappUri tokenSymbol timing { initialMinimumBalance cliffTime cliffAmount vestingPeriod vestingIncrement } votingFor } balanceChange { magnitude sgn } incrementNonce events actions callData callDepth preconditions { network { ${NET} } account { ${ACC} } validWhile ${R} } useFullCommitment implicitAccountCreationFee mayUseToken { parentsOwnToken inheritFromParent } authorizationKind { isSigned isProved verificationKeyHash }`;
const Q = `{ bestChain(maxLength: 290) { protocolState { consensusState { blockHeight } } transactions { zkappCommands { hash failureReason { failures index } zkappCommand { memo feePayer { body { publicKey fee validUntil nonce } authorization } accountUpdates { body { ${BODY} } authorization { proof signature } } } } } } }`;

const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'curl/8.7.1' }, body: JSON.stringify({ query: Q }) });
const data: any = await res.json();
const found = (data.data.bestChain as any[]).flatMap((b) => b.transactions.zkappCommands.map((c: any) => ({ height: b.protocolState.consensusState.blockHeight, c })));
const pick = wanted ? found.find((x) => x.c.hash === wanted) : found[0];
if (!pick) throw new Error('no zkApp command found in the node frontier');

// record every request the simulation makes to the node
const recorded: Record<string, string> = {};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const r = await realFetch(input, init);
  if (init && typeof init.body === 'string') recorded[init.body] = await r.clone().text();
  return r;
}) as typeof fetch;
const tx = transactionFromGraphql(pick.c);
const result = await simulate(tx, { network: 'mainnet' });
globalThis.fetch = realFetch;

writeFileSync(
  out,
  JSON.stringify(
    {
      note: 'A real mainnet zkApp command and the node responses recorded while simulating it. The command was already applied on chain at the given block, so replaying it against later state is expected to fail; see real-data.test.ts.',
      recordedAt: new Date().toISOString(),
      network: 'mainnet',
      block: pick.height,
      hash: pick.c.hash,
      failureReasonOnChain: pick.c.failureReason,
      command: pick.c,
      responses: recorded,
      simulated: { status: result.status, codes: result.failures.map((f) => f.code), meta: result.meta },
    },
    null,
    1
  )
);
console.log(`recorded ${pick.c.hash} (block ${pick.height}), ${Object.keys(recorded).length} node responses, simulate: ${result.status}`);
process.exit(0);
