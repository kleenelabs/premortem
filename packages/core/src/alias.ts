import { PrivateKey } from 'o1js';
import { replaceInText, rewriteStrings } from './util.js';

/**
 * Key aliasing (Phase 0, "A'"): the OCaml ledger verifies signatures, so every real public key in a
 * transaction is replaced by a throwaway key we hold. All output must be mapped back to real keys.
 */
export class AliasMap {
  private priv = new Map<string, PrivateKey>(); // real base58 -> alias private key
  private fwd = new Map<string, string>(); // real base58 -> alias base58
  private bwd = new Map<string, string>(); // alias base58 -> real base58

  ensure(real: string): PrivateKey {
    let k = this.priv.get(real);
    if (!k) {
      k = PrivateKey.random();
      const alias = k.toPublicKey().toBase58();
      this.priv.set(real, k);
      this.fwd.set(real, alias);
      this.bwd.set(alias, real);
    }
    return k;
  }

  aliasOf(real: string): string {
    this.ensure(real);
    return this.fwd.get(real)!;
  }

  keyOf(real: string): PrivateKey {
    return this.ensure(real);
  }

  realOf(alias: string): string | undefined {
    return this.bwd.get(alias);
  }

  allKeys(): PrivateKey[] {
    return [...this.priv.values()];
  }

  count(): number {
    return this.priv.size;
  }

  /** Real -> alias, applied to a whole JSON document. */
  rewrite<T>(json: T): T {
    return rewriteStrings(json, this.fwd);
  }

  /** Alias -> real, applied to free text such as an error message. */
  humanize(text: string): string {
    return replaceInText(text, this.bwd);
  }

  /** Alias -> real, applied to a JSON-like value. */
  restore<T>(json: T): T {
    return rewriteStrings(json, this.bwd);
  }
}
