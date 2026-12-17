// Small zkApp used by the test scenarios: 4 state fields, non-default permissions, one proof method.
// Class fields need "useDefineForClassFields": false (set in the root tsconfig).
import { Field, Permissions, SmartContract, State, declareMethods, declareState } from 'o1js';

export class MirrorTarget extends SmartContract {
  a = State<Field>();
  b = State<Field>();
  c = State<Field>();
  d = State<Field>();

  init() {
    super.init();
    this.a.set(Field(11));
    this.b.set(Field(22));
    this.c.set(Field(33));
    this.d.set(Field(44));
    this.account.permissions.set({
      ...Permissions.default(),
      editState: Permissions.proofOrSignature(),
      send: Permissions.proof(),
      setPermissions: Permissions.impossible(),
    });
  }

  async update(newA: Field) {
    this.a.requireEquals(this.a.get()); // precondition on appState[0]
    this.a.set(newA);
  }
}
declareState(MirrorTarget, { a: Field, b: Field, c: Field, d: Field });
declareMethods(MirrorTarget, { update: [Field] as any });
