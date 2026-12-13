# Security Specification — NEXO FINANCE AI (Phase 0 TDD)

## 1. Data Invariants
1. Every document across `users/{uid}` and its subcollections (`categories`, `transactions`, `assistantConversations`, `messages`) MUST belong strictly to `request.auth.uid == uid` and have `request.auth.token.email_verified == true`.
2. Monetary amounts (`amountCents`) MUST be positive integers (`> 0` and `<= 100000000000`). Floats, zero, or negative amounts are rejected.
3. Transactions MUST reference an existing category owned by the same user (`exists(/databases/$(database)/documents/users/$(uid)/categories/$(incoming().categoryId))`).
4. Immutable ownership and temporal fields (`uid`, `createdAt`) can never be altered after creation. `createdAt` on create and `updatedAt` on write MUST equal `request.time`.
5. No shadow/ghost fields are allowed (`keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` + `isValid*` on update).
6. Messages inside `assistantConversations` are append-only (updates forbidden) and bounded to 8000 chars.
7. AI daily usage counter (`aiRequestsToday`) cannot be decremented or forged on the same day.

## 2. The "Dirty Dozen" Attack Payloads (All Must Result in `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: Attempting `get` or `create` on `/users/u1/transactions/t1` with `auth == null`.
2. **Unverified email write**: Authenticated user with `email_verified: false` creating `/users/u1/transactions/t1`.
3. **Cross-user read (`get`)**: User `u2` reading `/users/u1/transactions/t1` or `/users/u1`.
4. **Cross-user list (`list`)**: User `u2` querying `/users/u1/transactions` or `/users/u1` collection.
5. **Identity spoofing on create**: User `u1` creating `/users/u1/transactions/t1` with `{ uid: "u2", ... }`.
6. **Shadow/Ghost field injection**: User `u1` creating or updating a transaction with `{ ..., isAdmin: true }`.
7. **Negative or float amount**: User `u1` creating transaction with `amountCents: -500` or `amountCents: 12.5`.
8. **Orphaned category reference**: User `u1` creating transaction with `categoryId: "non-existent-cat"`.
9. **ID poisoning**: Creating document with oversized/invalid ID (`"a".repeat(200)` or `"bad$id"`).
10. **Immutable field tampering**: Updating transaction to change `uid` or `createdAt`.
11. **Client timestamp forgery**: Creating transaction with backdated `createdAt` (`!= request.time`).
12. **AI quota reset tampering**: Updating `users/u1` on the same `aiLastRequestDate` to reset `aiRequestsToday` back to `0`.
