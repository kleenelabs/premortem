/** Mina transaction hashes: base58, about 52 characters, start with "5". Same rule as @premortem/core (tested). */
export const HASH_PATTERN = /^5[1-9A-HJ-NP-Za-km-z]{50,53}$/;
export const looksLikeHash = (s: string) => HASH_PATTERN.test(s.trim());
