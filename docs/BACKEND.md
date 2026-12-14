# OnCRE merchant app backend

This document explains the parts of the backend built for the **merchant mobile app**: how merchants sign up and sign in, how they verify who they are, and how their wallet works (money in, money out, history). It also covers the shared pieces those parts rely on.

It's written to be read top to bottom by someone new to the code. For the exact request and response of each route, open Swagger: `/doc` locally, `/docs/on-recovery` in production. Every route below starts with `/api/v1`.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Things every route has in common](#2-things-every-route-has-in-common)
3. [Merchant sign-up](#3-merchant-sign-up)
4. [Signing in, PIN and Face ID](#4-signing-in-pin-and-face-id)
5. [Financial institutions (KYB)](#5-financial-institutions-kyb)
6. [Getting a wallet (tier 2)](#6-getting-a-wallet-tier-2)
7. [How the wallet works](#7-how-the-wallet-works)
8. [Money coming in](#8-money-coming-in)
9. [Money going out (withdrawals)](#9-money-going-out-withdrawals)
10. [Transaction history and statements](#10-transaction-history-and-statements)
11. [Staff tools](#11-staff-tools)
12. [Background jobs](#12-background-jobs)
13. [Notifications](#13-notifications)
14. [Outside services](#14-outside-services)
15. [Environment variables](#15-environment-variables)
16. [Tests](#16-tests)
17. [Error codes](#17-error-codes)
18. [Still open](#18-still-open)
19. [Words used in this document](#19-words-used-in-this-document)

---

## 1. The big picture

A merchant (a business that uses OnCRE to recover debts) goes through three stages:

```
 Sign up ──► Tier 1 ──────────────► Tier 2
 phone, NIN,   can work on cases      BVN verified, has a wallet:
 PIN           (no money features)    receives payments, withdraws to their bank
```

Where the code lives:

| Folder | What's in it |
|---|---|
| `src/app/onboarding` | Sign-up, sign-in, PIN, Face ID, devices, NIN check, institution KYB |
| `src/app/wallet` | Wallet setup (BVN), wallet, ledger, payments, withdrawals, reconciliation, background jobs |
| `src/app/notification` | In-app notifications and push |
| `src/app/auth/guard` | Rate limit guard, staff-only guard |
| `src/services/*` | Connections to outside services: Termii (SMS), QoreID (identity), Paga (money), Firebase (push) |
| `src/helpers/pagination.ts`, `src/decorators/api-response.decorator.ts`, `src/handlers/exceptions/coded.exception.ts` | Shared helpers |

---

## 2. Things every route has in common

**Response shape.** A successful response looks like this:

```json
{ "success": true, "message": "Signed in", "data": { } }
```

A failed one looks like this:

```json
{ "success": false, "message": "Wrong PIN. 2 tries left.", "data": null, "code": "PIN_LOCKED", "nextStep": "..." }
```

The app should decide what to do from **`code`** (see [Error codes](#17-error-codes)) and show `message` to the user. Errors thrown before the route runs, by login or role checks, come as `{ statusCode, message, path, code? }`.

**Lists are paginated.** They take `page` (default 1) and `limit` (default 20, max 100). Older routes still accept `skip`.

**Money** is saved in **kobo** (₦1 = 100 kobo) so there are no decimal mistakes. The app receives naira.

**Dates in filters** are written `2026-11-30`, in Lagos time. A `to` date includes that whole day.

**Rate limits.** Public routes (sign-up, OTP, sign-in, PIN reset) are limited per IP address, e.g. `@RateLimit(20, 600)` means 20 requests every 10 minutes. The limits are loose on purpose, because many Nigerian mobile users share one IP address. Per-phone limits apply on top.

**Swagger helpers.** When you add a route, describe it with `@ApiOkData`, `@ApiErrors` and `@ApiErrorCodes` from `src/decorators/api-response.decorator.ts`, so Swagger shows the real response and error codes.

---

## 3. Merchant sign-up

```
signup ──► verify-phone ──► NIN ──► PIN ──► Face ID (optional) ──► terms ──► done (tier 1)
```

| # | Route | What happens |
|---|---|---|
| 1 | `POST /auth/merchant/signup` | First name, last name and phone. We send an SMS code (OTP) |
| 2 | `POST /auth/merchant/verify-phone` | The code plus the phone's `deviceId`. Returns an **onboarding token** (valid 30 minutes) used for the next steps |
| 3 | `POST /merchant/kyc/nin` | We check the NIN with QoreID. The names from step 1 must match the NIN, or we return `NAME_MISMATCH`. One NIN can only be used by one account (`NIN_IN_USE`) |
| 4 | `POST /merchant/onboarding/pin` | A 6-digit PIN. **The account exists from this point** |
| 5 | `POST /merchant/onboarding/biometric` | Optional: turn on Face ID or fingerprint |
| 6 | `POST /merchant/onboarding/terms` | Accept the terms |

**Picking up where they stopped.** Every response includes `nextStep` (`verify_phone`, `nin`, `pin`, `biometric`, `terms`, `wallet`), so if the merchant closes the app, the app knows which screen to show. If they try to sign in before finishing, they get `SIGNUP_INCOMPLETE` with `nextStep: "signup"`.

**SMS code rules**

| Rule | Value |
|---|---|
| Code valid for | 10 minutes |
| Resend allowed | once a minute, 5 times an hour (`POST /auth/merchant/resend-otp`) |
| Wrong codes before a wait | 3, then a 15-minute wait |

**Privacy.** NIN and BVN numbers are saved **encrypted**. To check whether a number is already used, we compare a hash made with `KYC_HASH_SECRET`. **Never change `KYC_HASH_SECRET`**, or every saved hash stops matching.

---

## 4. Signing in, PIN and Face ID

**Sign in with PIN:** `POST /auth/merchant/signin` with phone number or email, PIN, and the phone's `deviceId`.

| Wrong PIN count | What happens |
|---|---|
| 3rd | 15-minute wait (`PIN_LOCKED`) |
| 5th | another 15-minute wait, then the PIN must be reset (`PIN_CHANGE_REQUIRED`) |

**Forgot PIN:**
1. `POST /auth/merchant/forgot-pin` sends a code.
2. `POST /auth/merchant/forgot-pin/verify` returns a reset token, valid 10 minutes.
3. `POST /auth/merchant/forgot-pin/reset` sets the new PIN.

**Accounts made before PIN sign-in** (they have no PIN yet):
1. `POST /auth/merchant/create-pin` sends a code to their phone.
2. `POST /auth/merchant/create-pin/verify` checks the code, saves the PIN and signs them in.

**Face ID / fingerprint.** The phone creates a key pair. The **private key never leaves the phone**; we only save the public key.
- **Turn it on:** `POST /merchant/onboarding/biometric` during sign-up, or `POST /merchant/devices/biometric` from settings.
- **Sign in:**
  1. `POST /auth/merchant/signin/challenge` returns a one-time challenge, valid 2 minutes.
  2. The phone signs it with Face ID.
  3. `POST /auth/merchant/signin/biometric` checks the signature with the saved public key.
- **Turn it off:** `DELETE /merchant/devices/biometric/:deviceId`.

**Devices.** We keep one record per account per phone, so two accounts on the same phone don't mix. Other device routes:
- `POST /merchant/devices/push-token`: save the phone's push token.
- `POST /merchant/devices/signout`: this phone stops getting push notifications.

---

## 5. Financial institutions (KYB)

Financial institutions (merchant type `financial_institution`) **don't sign up in the app**. Staff create them with `POST /merchants`:
- Before the merchant is saved, the **CAC number is checked with QoreID** (`institution-kyb.service.ts`).
- `KYB_VERIFY_CAC=false` skips that check, for testing only. Production always checks.

Institution wallets are **not built yet**. The plan: staff create them manually after checking the institution's documents. The wallet code is ready for it, because every wallet has an `ownerType` (`standard` or `financial_institution`).

---

## 6. Getting a wallet (tier 2)

A tier 1 merchant upgrades by verifying their BVN. Routes are under `/merchant/verification`:

| # | Route | What happens |
|---|---|---|
| — | `GET /merchant/verification` | Shows where they are and the next step (`business_details`, `bvn`, `bvn_otp`, `face`, `wallet_pending`, `none`) |
| 1 | `POST /merchant/verification/business` | Business details |
| 2 | `POST /merchant/verification/bvn` | The BVN. The name on it must match their NIN (`BVN_NAME_MISMATCH`). One BVN per account (`BVN_IN_USE`) |
| 3a | `POST /merchant/verification/bvn/otp`, then `/bvn/otp/verify` | A code sent to the phone number on the BVN |
| 3b | `POST /merchant/verification/face/start`, then `/face` | Used instead of 3a when there's no phone number on the BVN (`BVN_NO_PHONE`), the code can't be sent, or the codes fail. A selfie is compared with the BVN photo |

After step 3:
1. The wallet is created as **pending**, and the merchant gets a "creating your wallet" notification.
2. A background job asks **Paga** to open an account for the merchant. Paga calls it a *subsidiary account*, and it has its own account number.
3. When Paga answers, we save the account number, **delete the stored BVN**, mark the wallet **active**, and notify the merchant.

Until then, wallet routes return `WALLET_PENDING`.

> The face check is a face match only: it compares the selfie with the BVN photo. There is no liveness check, by design.

---

## 7. How the wallet works

### Where the money is

Each merchant has **their own account at Paga** with real money in it. OnCRE's money is in OnCRE's main Paga account. The two are never mixed. Merchant money is not OnCRE's to spend; only commission is.

### The ledger: our record of every naira

The **ledger** (`src/app/wallet/ledger.service.ts`) is OnCRE's book of every money movement. It uses **double entry**: money always moves *from* one wallet *to* another, so the totals always balance.

There are two kinds of wallets in the ledger:

| Wallet | Belongs to | Used for |
|---|---|---|
| Merchant wallet | the merchant | their balance |
| `oncre_clearing` | OnCRE | money that has arrived but hasn't been passed to the merchant yet |
| `oncre_commission` | OnCRE | OnCRE's earnings |
| `oncre_payouts` | OnCRE | withdrawals sent to the bank but not confirmed yet |
| `oncre_fees` | OnCRE | fees OnCRE charges merchants, like SMS alerts. Kept apart from commission |
| `external` | nobody | the outside world: debtors, banks, fees |

**The golden rule: only the ledger changes balances.** Code never edits a balance directly. It moves the real money at Paga, then calls `ledger.post()` with a **journal**, a group of lines that must add up, for example "₦10,000 from clearing to merchant".

**Why it's safe:**
- **No double counting.** Every journal has a fixed id, e.g. `IN-<paymentId>-CREDIT`. Posting it a second time does nothing, so retries are safe.
- **All or nothing.** A journal either fully happens or doesn't happen at all, even if the server crashes halfway; a background job finishes or undoes it.
- **No negative balances.** A merchant wallet can't go below zero. If the money isn't there, nothing moves and the code gets `InsufficientFundsException`.
- **No races.** If the same journal is sent many times at once, only one request does the work; the others wait for its result.

> How it's all-or-nothing without database transactions: the journal is saved first as *pending*, and one request locks it. Each wallet then moves in one atomic update that leaves a small marker. Then the history rows are written, and the journal is marked *applied* and the markers are removed. The markers let any step safely run again.

### Balances the merchant sees

| Balance | Meaning |
|---|---|
| `availableBalance` | what they can spend or withdraw now |
| `lockedBalance` | money in a withdrawal that's in progress: already taken in our ledger, but Paga hasn't taken it from their account yet |

Example: balance ₦10,000, withdraw ₦5,000 + ₦50 fee → available ₦4,950, locked ₦5,050 → Paga takes it → locked ₦0.

### Database collections

| Collection | Holds |
|---|---|
| `wallets` | one per merchant plus the system wallets: balances, Paga account details |
| `ledger_journals` | every journal and its status (pending, applied, failed) |
| `wallet_entries` | one row per journal line, with the balance before and after. **This is the transaction history** |
| `incoming_payments`, `payment_requests` | money coming in |
| `withdrawals` | money going out |
| `reconciliations` | results of balance checks against Paga |
| `sms_alerts` | one row per paid SMS alert, with its fee steps |

---

## 8. Money coming in

### A debtor pays on a case

1. Staff (`POST /wallets/payment-accounts`) or the merchant (`POST /merchant/wallet/payment-accounts`) generates a **payment account**: a temporary account number for that case, valid 30 minutes. If the merchant has no wallet yet, staff get `MERCHANT_WALLET_REQUIRED` and the merchant is told to set one up.
2. The debtor transfers to it. Paga tells us through a webhook (`POST /webhooks/paga`). We only trust it if its signature checks out.
   The app can poll `GET /merchant/wallet/payment-accounts/:reference` to see if it has been paid.
3. We then post:

```
external ──► oncre_clearing             the money has arrived at OnCRE
             (Paga: top up the merchant's account with the amount minus commission)
oncre_clearing ──► merchant             credited to the merchant  (case_payment)
merchant ──► oncre_commission           OnCRE's cut               (commission)
```

**Commission depends on how old the debt is:**

| Debt age | Commission |
|---|---|
| up to 90 days | 10% |
| 91 to 180 days | 15% |
| over 180 days | 25% |

Example: ₦100,000 paid at 15% → merchant gets ₦85,000 and OnCRE keeps ₦15,000. The commission never reaches the merchant's Paga account, so they can't withdraw it by mistake.

### Someone sends money straight to the merchant's account number (top-up)

```
external ──► merchant      (top_up)
merchant ──► external      Paga's fee, if any (bank_fee)
```

There's no commission on top-ups. The merchant can also get a one-time account to fund their own wallet: `POST /merchant/wallet/payment-accounts` **without** a `caseId`.

**If something fails halfway**, a background job retries it. After 10 failed tries the payment is marked `failed`, and a super-admin can retry it after fixing the cause.

---

## 9. Money going out (withdrawals)

The merchant withdraws to **their own bank account**. They must be tier 2, enter their PIN, and the bank account name must match them (`ACCOUNT_NAME_MISMATCH`).

1. `POST /merchant/wallet/withdrawals/check` shows the fee and the total. With SMS alerts on, it also shows `smsAlertFee` and the total includes it (see [SMS alerts](#sms-alerts)).
2. `POST /merchant/wallet/withdrawals` starts it.

What happens next:

```
1. HOLD     merchant ──► oncre_payouts      amount + bank fee, as two lines.
            Refused if the balance is too low. lockedBalance goes up.
2. Paga takes the money from the merchant's account and sends it to the bank.
3. Result (webhook POST /webhooks/paga/payout, or we ask Paga every 5 minutes):
   paid    → oncre_payouts ──► external                     status: completed
   failed  → money put back in the merchant's Paga account,
             then oncre_payouts ──► merchant                 status: reversed
   unknown → status: needs_review, a super-admin checks with Paga and decides
```

- **Safe by default:** only Paga codes we know mean "failed" trigger a refund. Anything unclear goes to a person.
- **Refunded, then the bank paid anyway:** the refund is taken back automatically (journal `<ref>-RECOVER`).

Tracking: `GET /merchant/wallet/withdrawals` (list) and `GET /merchant/wallet/withdrawals/:reference` (one). `GET /merchant/wallet/banks` gives the bank list.

---

## 10. Transaction history and statements

The history is **not stored separately**. It's the merchant's own rows from the ledger (`wallet_entries`), so it always matches the balance.

| Route | Returns |
|---|---|
| `GET /merchant/wallet` | Balances and account details |
| `GET /merchant/wallet/transactions` | Paginated history |
| `GET /merchant/wallet/statement` | A downloadable statement for a date range, with opening and closing balances |

**Filters** (on both transactions and statement):

| Filter | Example | Meaning |
|---|---|---|
| `direction` | `credit` / `debit` | money in / money out |
| `type` | `withdrawal` or `case_payment,top_up` | one type or a comma list |
| `caseId` | | only one case |
| `from`, `to` | `2026-11-01` | dates, Lagos time (transactions only) |

**Transaction types:**

| `type` | Meaning | Money in or out |
|---|---|---|
| `case_payment` | a debtor paid on a case | in |
| `top_up` | money sent straight to their account number | in |
| `withdrawal_reversal` | a failed withdrawal came back | in |
| `withdrawal` | sent to their bank | out |
| `sms_charge` | an SMS alert fee (a credit row is that fee given back) | out |
| `bank_fee` | Paga or bank charge | out |
| `commission` | OnCRE's cut | out |

A withdrawal shows as two rows, the amount and the fee. Both carry the same withdrawal, so the app can show them together. OnCRE's side of each movement (clearing, payouts and so on) is never shown to merchants.

---

## 11. Staff tools

| Route | Who | What it's for |
|---|---|---|
| `POST /wallets/payment-accounts` | admin, super-admin, recovery-admin, recovery-officer | Payment account for a case |
| `GET /wallets/incoming-payments` | admin, super-admin | Incoming payments; `status=failed` for stuck ones |
| `POST /wallets/incoming-payments/:id/retry` | super-admin | Retry a failed payment after fixing the cause |
| `GET /withdrawals` | admin, super-admin | Withdrawals; `status=needs_review` for stuck ones |
| `POST /withdrawals/:reference/resolve` | super-admin | Close a stuck withdrawal as `paid` or `failed`, with a note on how it was checked |
| `GET /wallets/reconciliations` | admin, super-admin | Balance check results; `status=mismatch` for problems |
| `POST /wallets/:walletId/resume-withdrawals` | super-admin | Turn withdrawals back on after a mismatch is fixed |

**Every one of these money actions is written to the audit log**, whether it worked or failed: who did it, from which IP address and device, and what happened. The code is in `src/app/wallet/helpers/staff-audit.ts`, and admins read the log at `GET /logs/audit`.

There's also a staff-only guard (`staff.guard.ts`) that allows any OnCRE staff role and refuses merchants and customers.

---

## 12. Background jobs

All in `src/app/wallet/wallet.cron.ts`. Each job skips a run if its previous run is still going, and works in small batches (50 to 100 records), so it stays light.

| Job | How often | What it does |
|---|---|---|
| Ledger recovery | every minute | Finishes or undoes journals cut off by a crash or deploy |
| Wallet creation | every minute | Opens Paga accounts for pending wallets |
| Incoming payment retry | every minute | Retries payments that stopped halfway |
| Withdrawal retry | every minute | Retries withdrawals not yet sent |
| SMS alerts | every minute | Sends SMS alerts that are due, retries failed ones, and gives back fees for alerts that were never sent |
| Payment status | every 5 minutes | Asks Paga about payments in case we missed a webhook |
| Withdrawal status | every 5 minutes | Asks Paga about withdrawals in progress |
| Reconciliation | 1am daily, 2am Sundays (Lagos) | Compares each merchant's Paga balance with our ledger (available + locked). If they differ, that wallet's withdrawals pause (`WITHDRAWALS_PAUSED`) until a super-admin resumes them |

---

## 13. Notifications

Merchants get an **in-app notification** and, if their phone has a push token, a **push notification** (Firebase).

| When | Type |
|---|---|
| BVN submitted / verified / face verified | `bvn_submitted`, `bvn_verified`, `face_verified` |
| Wallet being created / ready, tier upgraded | `wallet_creating`, `wallet_ready`, `tier_upgraded` |
| Payment received on a case / wallet funded | `payment_received`, `wallet_funded` |
| Staff tried to create a payment account but they have no wallet | `payment_waiting` |
| Withdrawal completed / failed | `withdrawal_completed`, `withdrawal_failed` |

Routes:
- `GET /merchant/notifications`: list.
- `PATCH /merchant/notifications/read-all`: mark all read.
- `PATCH /merchant/notifications/:id/read`: mark one read.

### SMS alerts

Paid SMS alerts for money in and out, like a bank alert. **Off by default**; the merchant turns them on in settings.

| Route | What it does |
|---|---|
| `GET /merchant/settings/notifications` | `{ smsAlerts, fee, available }`. `fee` is naira per alert; `available` is false until they have a wallet |
| `PATCH /merchant/settings/notifications` | `{ "smsAlerts": true }`. Needs a wallet. The app should show the fee before they confirm |

**When an alert goes out** (one SMS per event, never one per ledger row):

| Event | Kind | Amount in the SMS |
|---|---|---|
| A debtor paid on a case | Credit | what landed, after commission |
| Top-up | Credit | the amount less any bank charge |
| Withdrawal paid by the bank | Debit | amount + bank charge |
| Withdrawal reversed | Credit | the money that came back |

Example: `OnCRE Credit: NGN85,000.00 | Case payment from CHIDI OKEKE | Bal: NGN120,450.00 | 09-Dec 14:32` (Lagos time).

**What it costs.** `SMS_ALERT_FEE` (naira) per alert, charged **per SMS** from the merchant's wallet. `0` or not set means free.
1. **Ledger:** merchant → `oncre_fees` (`sms_charge`). The fee sits in `lockedBalance` until Paga moves it.
2. **Paga:** `charge()` from the merchant's Paga account to OnCRE's, then it's unlocked.
3. **Paga's own charge:** Paga says moving money from a merchant account to ours is free. If a reply ever shows a fee anyway, it comes out of the merchant's account and is recorded as a `bank_fee` row, so the nightly check still matches.

**Rules**
- **No balance for the fee:** the alert still goes out, it's just not charged.
- **SMS fails 5 times:** not sent, and the fee is given back (Paga refund + ledger). Paga's own charge isn't given back.
- **Withdrawals:** the SMS fee must fit in the balance with the withdrawal, and it's taken when the withdrawal starts. The SMS goes out once the bank pays. If the withdrawal is reversed, there's no debit alert, the fee is given back, and the money coming back gets its own credit alert.
- **Never blocks money.** An SMS or fee problem never stops a payment or withdrawal; a background job (every minute) retries.
- Code: `src/app/wallet/sms-alert.service.ts`. Journals: `SMS-<id>-FEE`, `SMS-<id>-REFUND`, `SMS-<id>-PAGAFEE`.

---

## 14. Outside services

Each service sits behind an adapter in `src/services/`, chosen by an environment variable, so a provider can be swapped without changing the modules.

| Service | Used for | Folder | Chosen by |
|---|---|---|---|
| Termii | SMS codes | `src/services/sms` | `SMS_PROVIDER` |
| QoreID | NIN, BVN, BVN face match, CAC | `src/services/kyc`, `src/services/qoreid` | `KYC_PROVIDER` |
| Paga | merchant accounts, payment accounts, top-ups, withdrawals | `src/services/wallet`, `src/services/paga` | `WALLET_PROVIDER` |
| Firebase | push notifications | `src/services/push` | `PUSH_PROVIDER` |

**QoreID answers are cached for 30 days** (`src/services/kyc/cache.ts`, collection `kyc_lookups`):
- **What's cached:** NIN, BVN and CAC lookups, shared by all users. A retry after a name mismatch, or the same number from another user, doesn't cost another call.
- **Only found records are cached.** A typo or a provider error is asked again next time.
- **A passed face check is cached too, but only for the same merchant + BVN.** If that merchant has to redo the selfie within 30 days (say the wallet step failed after it), we reuse the pass. It is never shared by BVN alone, or anyone who knew a verified BVN could skip the selfie. A failed selfie is not cached.
- **Stored safely:** the number is stored only as a hash, and the record (name, BVN phone, company name) is encrypted. MongoDB deletes each entry automatically after 30 days (TTL index on `expiresAt`).
- **Never blocks a check:** if the cache can't be read or written, we just call QoreID.

**Paga notes**
- Our server's IP address must be **whitelisted** with Paga, for sandbox and live separately.
- Sandbox and live keys are different.
- Paga's docs: https://developer-docs.paga.com/docs/subsidiary-accounts

**What Paga told us (December 2026)**

| Question | Paga's answer | What it means for us |
|---|---|---|
| A payout to a bank fails: where does the money go? | Back to the **business account** (payouts are sent from it) | Already handled: we move it back to the merchant's Paga account and reverse it in the ledger |
| A bank reverses a transfer days after it was reported successful | It also returns to the **business account**. **No webhook** for it (not documented) | **Not handled yet.** Our ledger still says "completed", so the merchant has lost the money in our records, and only someone checking Paga's statement will notice |
| Which payout codes mean "failed for sure"? | See https://developer-docs.paga.com/docs/error-codes | Already used. Codes we don't know go to staff review, never to an automatic refund |
| Can a "failed" transaction later succeed? | **No** | Our "bank paid after we refunded" check is only a safety net |
| Moving money from a merchant's account to ours (`charge`, used for commission, withdrawals and SMS fees) | **Free** | Nothing to record. The SMS alert code still records a fee if Paga's reply ever shows one |
| Rate limits | Up to **10 requests in quick succession**, **per API key**. Above that they return **Too Many Requests**. https://developer-docs.paga.com/docs/best-practices gives no numbers, only: back off on status checks (3 seconds, then double) | Handled in `src/services/paga/service.ts`: at most `PAGA_MAX_CONCURRENT` requests at once per server (default 8, the rest wait their turn). The limit is per API key, so **servers sharing the key must add up to 10 or less** (2 servers → 5 each). On Too Many Requests we wait (Retry-After, or 1 second) and try once more; if it's still busy we throw, so the job retries later with the same reference. It's never read as "refused" |

---

## 15. Environment variables

Names only. Never commit `.env` or share its values.

| Area | Variables |
|---|---|
| SMS (Termii) | `TERMII_API_KEY`, `TERMII_SECRET_KEY`, `TERMII_SENDER_ID` |
| SMS alerts | `SMS_ALERT_FEE` (naira per alert, `0` or missing = free) |
| Identity (QoreID) | `QOREID_CLIENT_ID`, `QOREID_SECRET_KEY` |
| Encryption of NIN/BVN | `KYC_HASH_SECRET` (**never change it**) |
| Institution check | `KYB_VERIFY_CAC` (`false` skips the CAC check, not allowed in production) |
| Paga | `PAGA_BASE_URL`, `PAGA_BUSINESS_BASE_URL`, `PAGA_PUBLIC_KEY`, `PAGA_SECRET_KEY`, `PAGA_HASH_KEY`, `PAGA_PAYER_FEE_SHARE`, `PAGA_MAX_CONCURRENT` (requests at once per server, default 8; all servers on one key must add up to 10 or less) |
| Push (Firebase) | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` |
| Provider choice | `SMS_PROVIDER`, `KYC_PROVIDER`, `WALLET_PROVIDER`, `PUSH_PROVIDER` |

---

## 16. Tests

```bash
npm run test
```

The ledger has extra tests that run against a **real MongoDB**, because its safety depends on how MongoDB behaves. They're skipped unless you give them a **throwaway** database, which they wipe:

```bash
NODE_OPTIONS=--experimental-vm-modules \
LEDGER_TEST_MONGO_URL=mongodb://127.0.0.1:27018/ledger_test \
npx jest ledger
```

Never point `LEDGER_TEST_MONGO_URL` at a real database. `NODE_OPTIONS` is required: without it, the MongoDB driver can't connect inside jest and fails with "Missing required sub-document 'driver'".

---

## 17. Error codes

The app should react to these codes.

| Code | Meaning | What the app should do |
|---|---|---|
| `ACCOUNT_EXISTS` | this phone number already has an account | go to sign in |
| `SIGNUP_INCOMPLETE` | sign-up not finished | continue sign-up from `nextStep` |
| `OTP_DELIVERY_FAILED` | the BVN code couldn't be sent | try again, or use the face check |
| `NAME_MISMATCH` | name doesn't match the NIN | let them fix the name |
| `NIN_IN_USE` | this NIN is already on another account | go to sign in (`nextStep: sign_in`) |
| `PIN_LOCKED` | too many wrong PINs | show the wait time |
| `PIN_CHANGE_REQUIRED` | locked twice | go to forgot PIN |
| `BUSINESS_DETAILS_REQUIRED` | business details missing | show the business form |
| `BVN_REQUIRED` | needs a BVN first | show the BVN step |
| `BVN_NAME_MISMATCH` | BVN name doesn't match the NIN | contact support |
| `BVN_IN_USE` | BVN already used by another account | contact support |
| `BVN_NO_PHONE` | there's no phone number on the BVN | use the face check |
| `BVN_OTP_LOCKED` | too many wrong BVN codes | use the face check or wait |
| `FACE_MISMATCH` | selfie doesn't match the BVN photo | retake |
| `WALLET_PENDING` | wallet is still being created | show "we'll notify you" |
| `WALLET_RESTRICTED` | tier 1: BVN not verified yet, so no wallet | show the wallet setup steps |
| `MERCHANT_WALLET_REQUIRED` | (staff) merchant has no wallet | the merchant has been notified |
| `ACCOUNT_NAME_MISMATCH` | bank account isn't in the merchant's name | use their own account |
| `WITHDRAWALS_PAUSED` | paused after a balance mismatch | contact support |

---

## 18. Still open

| Topic | Waiting on |
|---|---|
| Late bank reversals: the money lands in OnCRE's business account and Paga sends no webhook. We need a staff action to give it back to the merchant | design (being discussed) |
| How much of Paga's collection fee the debtor pays (`PAGA_PAYER_FEE_SHARE`) | the client |
| Sandbox keys and IP whitelisting | Paga |
| Is our Termii sender ID approved for transaction alerts, not only OTPs? | Termii |
| Institution wallets | design not agreed yet |
| Paying OnCRE's commission out to its bank account | not built |
| Separate SMS limits per code type (sign-up vs PIN reset) | not built |

---

## 19. Words used in this document

| Word | Meaning |
|---|---|
| **NIN** | National Identity Number |
| **BVN** | Bank Verification Number |
| **KYC / KYB** | checking who a person is / checking a business is real |
| **CAC** | Corporate Affairs Commission, Nigeria's business registry |
| **OTP** | one-time code sent by SMS |
| **Tier 1 / Tier 2** | without a wallet / with a wallet |
| **Subsidiary account** | Paga's name for the merchant's own account inside OnCRE's Paga setup |
| **Payment account** | a temporary account number for one case payment, valid 30 minutes |
| **Ledger** | OnCRE's record of every money movement |
| **Journal** | one money movement in the ledger, made of lines that add up |
| **Webhook** | a message Paga sends our server when something happens |
| **Reconciliation** | checking our balances against Paga's |
| **Kobo** | ₦1 = 100 kobo; money is saved in kobo |
