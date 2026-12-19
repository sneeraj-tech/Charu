/**
 * Firestore Security Rules adversarial specification test runner (Phase 0 TDD).
 * Run with the Firebase Emulator Suite (`@firebase/rules-unit-testing`) when an
 * emulator environment is available.
 */
import { readFileSync } from 'node:fs';

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Self-admin registration on /users/alice', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Shadow field coinBalance on /users/alice', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Role escalation update on /users/alice', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cross-user PII GET /users/bob as alice', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Unverified admin email spoof on LIST /users', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Direct wallet CREATE /wallets/alice', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Fake transaction CREATE /transactions/fake1', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Cross-user conversation GET /users/bob/conversations/she_hates_me', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Orphan message CREATE without parent conversation', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Overlong / invalid character document ID poisoning', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Backdated createdAt timestamp on conversation', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'friendLinesUsed > 30 overflow on conversation update', expected: 'PERMISSION_DENIED' },
] as const;

export function loadRulesSource(): string {
  return readFileSync('firestore.rules', 'utf8');
}
