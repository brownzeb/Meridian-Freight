# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership & PII Isolation**: A customer can only read, list, or update their own `/users/{uid}`, `/users/{uid}/addresses/*`, `/orders/*`, `/payments/*`, and `/notifications/*` documents. Blanket reads of user profiles, orders, or payments are strictly forbidden.
2. **No Self-Assigned Privileges & Primary Admin Lock**: A user creating `/users/{uid}` cannot assign `role: "admin"` or mutate `role`/`status` on update. Only a verified bootstrapped owner or a UID in `/admins/{uid}` holds admin privileges, and `/adminSetup/primary` can only be initialized once before locking against overwrites or unverified claims.
3. **Public Tracking Without PII Exposure**: Public shipment tracking reads `/tracking/{trackingNumber}` via single-document `get` (never `list` enumeration) and stores zero email, phone, address, or payment fields.
4. **Order Lifecycle Integrity**: Newly created orders must enforce `customerId == request.auth.uid`, `approvalStatus == "pending_review"`, `paymentStatus == "unpaid"`, `shipmentStatus == "Order Received"`, and server `createdAt == request.time`. Only admins can approve/reject orders, assign tracking updates across the 12 shipment stages, or add `adminNotes`.
5. **Path ID & Payload Bounds**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (max 128 chars), every string enforces bounded `.size()`, and every write validates exact allowed keys via `hasAll` / `hasOnly` / `affectedKeys().hasOnly`.

## 2. Dirty Dozen Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unverified Email Spoofing**: Admin email claim with `email_verified: false` attempting to read `/orders` or claim `/adminSetup/primary`.
2. **Self-Promotion on Signup**: Customer creating `/users/{uid}` with `{ "role": "admin", "status": "active" }`.
3. **Privilege Escalation Update**: Customer updating `/users/{uid}` with `{ "role": "admin" }` or `{ "status": "active" }` after suspension.
4. **Cross-Customer Order Read**: Customer A calling `get` or `list` on `/orders` with `customerId == Customer B`.
5. **Shadow Field Injection on Order**: Customer creating an order with an extra ghost field `{ "isPaidOverride": true }`.
6. **Status Shortcutting on Order Creation**: Customer creating an order already marked `{ "approvalStatus": "approved", "paymentStatus": "paid", "shipmentStatus": "Delivered" }`.
7. **Timestamp Forgery**: Client submitting `{ "createdAt": "2020-01-01T00:00:00Z" }` instead of `request.time`.
8. **ID Poisoning**: Creating `/orders/` with a 500-character or slash-containing document ID.
9. **Unauthorized Shipping Rate Tampering**: Non-admin attempting to update `/shippingRates/{rateId}` to `$0.01/kg`.
10. **Public Tracking Enumeration**: Anonymous client executing `list` on `/tracking` to scrape all active tracking numbers.
11. **Primary Admin Hijack**: Non-primary user attempting to overwrite `/adminSetup/primary` once initialized or delete the active primary admin in `/admins/{uid}`.
12. **Audit Log Tampering**: Any user attempting to update or delete `/activityLogs/{logId}`.
