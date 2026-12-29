# Security Specification (Phase 0 TDD)

## Data Invariants
1. All Firestore paths default to deny (`match /{document=**} { allow read, write: if false; }`).
2. Every user-scoped resource lives under `/users/{userId}` where only the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`) can write, and only `request.auth.uid == userId` can read.
3. No global collection listing (`allow list: if false` on `/users`). Subcollection `allow list` rules explicitly enforce `isOwner(userId) && resource.data.ownerId == request.auth.uid`.
4. Every subcollection `create` verifies parent profile existence via `exists(/databases/$(database)/documents/users/$(userId))`.
5. `ownerId`, `uid`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
6. Every string field enforces strict `.size()` bounds; every array (`messages`) is bounded (`size() <= 30`) with element type guard.
7. No PII (`email`, `phone`, `address`) is stored in any Firestore document.
8. Every `update` block begins with its `isValid[Entity]` helper and uses `incoming().diff(existing()).affectedKeys().hasOnly(...)`.

## Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/users/abc/library/book1` (`request.auth == null`).
2. Cross-user read or list on `/users/otherUid/notes` while signed in as `userA`.
3. Unverified email user write (`email_verified: false`) on `/users/userA/sync/settings`.
4. Collection list query on `/users`.
5. Create with mismatched `ownerId` (`ownerId: "otherUid"` at `/users/userA/notes/n1`).
6. Create with invalid document ID (`noteId` containing `.` or `$` or > 128 chars).
7. Create with shadow field (`isAdmin: true` or `role: "admin"`) on any subcollection doc.
8. Create with forged `createdAt` timestamp not equal to `request.time`.
9. Create with oversized string (`excerpt` > 1000 chars or `title` > 300 chars) or wrong type (`speed: "fast"`).
10. Create thread with `messages.size() > 30` or non-map element at index 0.
11. Update attempting to mutate immutable `ownerId` or `createdAt`, or inject extra key.
12. Delete request on `/users/userA` or `/users/userA/sync/settings`.
