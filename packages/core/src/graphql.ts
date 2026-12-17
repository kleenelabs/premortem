import { PremortemError } from './types.js';

/**
 * A zkApp command as the Mina node's GraphQL API returns it (`bestChain`, `pooledZkappCommands`, ...).
 * Its shape is almost exactly what `tx.toJSON()` prints: the same nullable preconditions, `authorizationKind`,
 * `mayUseToken` and `callDepth`. Only the wrapping differs.
 */
export interface GraphqlZkappCommand {
  zkappCommand?: {
    memo?: string;
    feePayer: { body: Record<string, unknown>; authorization: string | null };
    accountUpdates: { body: Record<string, unknown>; authorization: { proof?: string | null; signature?: string | null } }[];
  };
}

/** Turn a GraphQL zkApp command into the JSON string `simulate()` takes. */
export function transactionFromGraphql(cmd: GraphqlZkappCommand): string {
  const z = cmd?.zkappCommand;
  if (!z || !z.feePayer?.body || !Array.isArray(z.accountUpdates)) {
    throw new PremortemError('This is not a zkApp command from the node GraphQL API (missing zkappCommand.feePayer or accountUpdates).', 'invalid-input');
  }
  return JSON.stringify({
    feePayer: { body: z.feePayer.body, authorization: z.feePayer.authorization },
    accountUpdates: z.accountUpdates.map((u) => ({
      body: u.body,
      authorization: { proof: u.authorization?.proof ?? null, signature: u.authorization?.signature ?? null },
    })),
    memo: z.memo ?? '',
  });
}

const R = '{ lower upper }';
const EPOCH = `{ ledger { hash totalCurrency ${R} } seed startCheckpoint lockCheckpoint epochLength ${R} }`;
const NET = `snarkedLedgerHash blockchainLength ${R} minWindowDensity ${R} totalCurrency ${R} globalSlotSinceGenesis ${R} stakingEpochData ${EPOCH} nextEpochData ${EPOCH}`;
const ACC = `balance ${R} nonce ${R} receiptChainHash delegate state actionState provedState isNew`;
const PERM = 'editState send receive access setDelegate setPermissions setVerificationKey { auth txnVersion } setZkappUri editActionState setTokenSymbol incrementNonce setVotingFor setTiming';
const BODY = `publicKey tokenId update { appState delegate verificationKey { data hash } permissions { ${PERM} } zkappUri tokenSymbol timing { initialMinimumBalance cliffTime cliffAmount vestingPeriod vestingIncrement } votingFor } balanceChange { magnitude sgn } incrementNonce events actions callData callDepth preconditions { network { ${NET} } account { ${ACC} } validWhile ${R} } useFullCommitment implicitAccountCreationFee mayUseToken { parentsOwnToken inheritFromParent } authorizationKind { isSigned isProved verificationKeyHash }`;

/** Everything of a zkApp command that `simulate()` needs, as a GraphQL selection. */
export const ZKAPP_COMMAND_FIELDS = `hash failureReason { failures index } zkappCommand { memo feePayer { body { publicKey fee validUntil nonce } authorization } accountUpdates { body { ${BODY} } authorization { proof signature } } }`;
