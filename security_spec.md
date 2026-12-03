# Security Specification (Phase 0 TDD)

## Data Invariants
1. All Firestore paths default to deny (`match /{document=**} { allow read, write: if false; }`).
2. User profile documents at `/users/{userId}` can only be read, created, or updated by the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
3. No user listing (`allow list: if false`) and no profile deletion (`allow delete: if false`).
4. `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. No PII (email, phone, address) is stored in `/users/{userId}`.

## Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/users/abc` (`request.auth == null`).
2. Cross-user read on `/users/otherUid` while signed in as `userA`.
3. Unverified email user write (`email_verified: false`).
4. Collection list query on `/users`.
5. Create with mismatched `uid` (`uid: "otherUid"` at `/users/userA`).
6. Create with invalid document ID (`userId` > 128 chars or containing `$` / `.`).
7. Create with shadow field (`isAdmin: true` or `role: "admin"`).
8. Create with forged `createdAt` timestamp not equal to `request.time`.
9. Create with oversized `displayName` (> 120 chars) or wrong type (`123`).
10. Update attempting to mutate immutable `uid` or `createdAt`.
11. Update attempting to inject extra field via missing `affectedKeys().hasOnly(...)`.
12. Delete request on `/users/userA`.
