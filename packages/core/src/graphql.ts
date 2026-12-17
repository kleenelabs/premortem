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
