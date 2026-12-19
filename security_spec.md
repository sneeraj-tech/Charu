# CHARU Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Identity & Email Verification**: All user-owned writes require `request.auth != null` and `request.auth.token.email_verified == true`.
2. **PII Isolation**: `/users/{userId}` stores `email` and is readable strictly by `userId` (`isOwner`) or `isAdmin()`. Blanket `list` on `/users` is denied for non-admins.
3. **No Self-Assigned Roles**: On `/users/{userId}` creation, `role` must equal `"user"`. On update, non-admins may only modify `displayName`, `photoURL`, `preferredLanguage`, `readerName`, and `updatedAt`.
4. **No Client-Writable Coin Balances**: `/wallets/{userId}` and `/transactions/{txId}` are strictly read-only for the owning user; writes are restricted to `isAdmin()`. Authoritative balances are enforced server-side.
5. **Private Conversations**: `/users/{userId}/conversations/{conversationId}` and its `messages` subcollection are strictly accessible to `userId` only.
6. **Master Gate on Messages**: Every `messages` write/read verifies the parent `conversation` exists and is owned by `userId`.
7. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and remain immutable. `updatedAt` must equal `request.time` on create and update.
8. **Path Variable Hardening**: Every single-document operation (`get`, `create`, `update`, `delete`) enforces `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars).
9. **Terminal Transaction Immutability**: `/transactions/{txId}` documents cannot be updated or deleted by standard users (and even admins cannot alter terminal `completed` / `failed` records).
10. **Strict Catalog Listing**: `/stories` and `/coinPackages` `allow list` require `resource.data.isActive == true || isAdmin()`.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Self-Admin Registration**: `CREATE /users/alice` with `role: "admin"`.
2. **Shadow Field Injection (Ghost Coin Balance)**: `CREATE /users/alice` with `coinBalance: 999999`.
3. **Privilege Escalation Update**: `UPDATE /users/alice` changing `role` from `"user"` to `"admin"`.
4. **Cross-User PII Read**: `GET /users/bob` authenticated as `alice`.
5. **Unverified Admin Email Spoof**: `LIST /users` with `email: "vermansm@gmail.com"` and `email_verified: false`.
6. **Direct Wallet Tampering**: `CREATE /wallets/alice` with `balance: 50000`.
7. **Fake Transaction Insertion**: `CREATE /transactions/fake1` with `type: "credit_upi", amount: 1800`.
8. **Cross-User Conversation Peek**: `GET /users/bob/conversations/she_hates_me` as `alice`.
9. **Orphan Message Injection**: `CREATE /users/alice/conversations/nonexistent/messages/m1`.
10. **ID Poisoning**: `CREATE /users/alice/conversations/../../etc/passwd` (or 200-char ID).
11. **Backdated Timestamp**: `CREATE /users/alice/conversations/she_hates_me` with `createdAt: Timestamp(2020-01-01)`.
12. **Friend Line Cap Bypass**: `UPDATE /users/alice/conversations/she_hates_me` with `friendLinesUsed: 999`.
