// S4: build networkState JSON from fetchLastBlock and trigger
//     Protocol_state_precondition_unsatisfied and Valid_while_precondition_unsatisfied.
import { AccountUpdate, Field, Ledger, Mina, UInt32, fetchLastBlock, initializeBindings } from 'o1js';
import { mlPublicKey, networks } from './lib.js';

await initializeBindings();
const endpoint = networks.mainnet.graphql[0]!;
const last = await fetchLastBlock(endpoint);
const networkStateJson = JSON.stringify(last);
console.log('fetched block: blockchainLength =', last.blockchainLength.toString(),
  '| globalSlotSinceGenesis =', last.globalSlotSinceGenesis.toString());
console.log('networkState JSON keys:', Object.keys(JSON.parse(networkStateJson)));

const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
Mina.setActiveInstance(Local);
const [feePayer, target] = Local.testAccounts;

async function build(kind: 'length' | 'validWhile', lo: number, hi: number) {
  const tx = await Mina.transaction({ sender: feePayer!, fee: 100_000_000 }, async () => {
    const au = AccountUpdate.createSigned(target!);
    if (kind === 'length') au.network.blockchainLength.requireBetween(UInt32.from(lo), UInt32.from(hi));
    else au.currentSlot.requireBetween(UInt32.from(lo), UInt32.from(hi));
  });
  await tx.prove();
  return tx.sign([feePayer!.key, target!.key]).toJSON();
}

function apply(label: string, json: string) {
  const ledger = Ledger.create();
  ledger.addAccount(mlPublicKey(feePayer!), '1000000000000');
  ledger.addAccount(mlPublicKey(target!), '1000000000');
  let res = 'ACCEPTED';
  try {
    ledger.applyJsonTransaction(json, '1000000000', networkStateJson);
  } catch (e) {
    res = 'REJECTED ' + ((e as Error)?.message ?? JSON.stringify(e)).slice(0, 300);
  }
  console.log(`[${label}] ${res}`);
}

const L = Number(last.blockchainLength.toString());
const S = Number(last.globalSlotSinceGenesis.toString());
apply('blockchainLength in [0,10]   (expect Protocol_state_precondition_unsatisfied)', await build('length', 0, 10));
apply(`blockchainLength in [${L - 100},${L + 100}] (expect ACCEPTED)`, await build('length', L - 100, L + 100));
apply('validWhile slot in [0,10]    (expect Valid_while_precondition_unsatisfied)', await build('validWhile', 0, 10));
apply(`validWhile slot in [${S - 100},${S + 100}] (expect ACCEPTED)`, await build('validWhile', S - 100, S + 100));
