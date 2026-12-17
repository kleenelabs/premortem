// Step 0.2: list what the low-level o1js Ledger really exposes at runtime.
// NOTE: `Ledger` is undefined until the bindings are initialized.
import * as o1js from 'o1js';

console.log('Ledger before init:', typeof (o1js as any).Ledger);
await o1js.initializeBindings();
const { Ledger } = o1js as any;
console.log('Ledger after init :', typeof Ledger);

const l = Ledger.create();
console.log('instance own :', Object.getOwnPropertyNames(l));
console.log('prototype    :', Object.getOwnPropertyNames(Object.getPrototypeOf(l)));
console.log('static       :', Object.getOwnPropertyNames(Ledger));
