# Security Specification & Threat Model

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every user document (`users/{userId}`) and all subcollections (`profiles`, `videos`, `logs`, `sessions`) are accessible only when `request.auth != null`, `request.auth.uid == userId`, and `request.auth.token.email_verified == true`.
2. **Parent Master Gate**: Subcollection reads and writes require the parent `users/{userId}` document to exist with `uid == request.auth.uid`.
3. **Referential Integrity on Video Creation**: Creating a video under `users/{userId}/videos/{videoId}` requires that the referenced `profileId` exists under `users/{userId}/profiles/{profileId}` and belongs to `userId`.
4. **Terminal State Locking**: Once a video reaches `status == 'uploaded'`, its `status`, `youtubeVideoId`, `youtubeUrl`, `fileHash`, and `sourceId` are permanently immutable to prevent duplicate uploads or status tampering.
5. **Temporal Integrity & Field Immutability**: `createdAt` must equal `request.time` on creation and never change; `updatedAt` must equal `request.time` on create/update; `ownerId` and `uid` cannot be reassigned.
6. **Size & Key Bounds**: All strings enforce explicit `.size()` ceilings and all documents use strict `hasAll`/`hasOnly` and `affectedKeys().hasOnly()` checks.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read**: `get /users/userA/videos/v1` with `auth == null`.
2. **Cross-Tenant Read**: `get /users/userA/videos/v1` as `userB`.
3. **Unverified Email Write**: `create /users/userA` with `auth.token.email_verified == false`.
4. **Shadow Field Injection**: `create /users/userA` containing `role: "admin"` or `isSuperAdmin: true`.
5. **Path ID Poisoning**: `create /users/userA/profiles/../../admin` or 500-char ID.
6. **Timestamp Forgery**: `create /users/userA/videos/v1` with client-supplied past `createdAt`.
7. **Orphan Video Creation**: `create /users/userA/videos/v1` referencing a nonexistent `profileId`.
8. **Owner Spoofing**: `create /users/userA/profiles/p1` with `ownerId: "userB"`.
9. **Terminal State Reversal**: `update /users/userA/videos/v1` changing `status` from `'uploaded'` back to `'queued'`.
10. **Value Poisoning**: `update /users/userA/videos/v1` setting `youtubeTitle` to a 5,000-char string (`> 100`).
11. **Oversized Array Poisoning**: `create /users/userA/sessions/s1` with 25 `videoIds` (`> 10`).
12. **Blanket List Scraping**: `list /users` or `list /users/userA/videos` by `userB`.
