# PRD: Inventory & Sales Order Web App (MERN)

**Stack:** React, Node.js, Express, MongoDB Atlas | **Hosting:** GitHub + Vercel | **Timebox:** ~60 min

**Guiding priority:** stock correctness and a working deployed app come before visual polish.

## 1. Overview

A distributor needs a small web app to maintain product inventory and process customer sales orders. Users create products, build multi-line sales orders, and move orders through Draft, Confirmed and Cancelled states. Stock is deducted and restored only on the correct transitions, and never twice.

## 2. Goals and Non-Goals

**Goals**

- Create and list products with unique SKUs and validated values.
- Create sales orders with multiple lines; price comes from the saved product price; line totals and Grand Total are calculated.
- Enforce the order status lifecycle with exact stock rules.
- Guarantee atomic, idempotent stock changes (no partial deductions, no double adjustments).
- Persist all data in MongoDB; data survives refresh.
- Public Vercel deployment, source on GitHub, secrets only in environment variables.

**Non-Goals**

- Authentication and roles, multi-warehouse, taxes and discounts, invoicing or PDF, payments, editing or deleting products, pagination and search, and UI polish.

## 3. Users

A single user type: the distributor's staff, who manage stock and enter or confirm customer orders. No login in v1.

## 4. Functional Requirements

### 4.1 Products

| Field | Rule |
|---|---|
| Product Name | Required, trimmed, non-empty |
| SKU | Required, unique (case-insensitive, stored uppercase and trimmed); unique index in MongoDB |
| Unit Price | Required number, greater than 0, max 2 decimals |
| Available Stock | Required integer, 0 or more |

- `POST /api/products` creates a product. A duplicate SKU returns **409** with a clear message.
- `GET /api/products` lists products with current stock.
- Invalid values (negative price, fractional or negative stock, missing name) return **400** with field-level errors.

### 4.2 Sales Orders

- Inputs: Customer Name (required) and one or more items, each a product plus a quantity.
- Quantity must be an integer of at least 1. Zero, negative and fractional values are rejected.
- The **server** looks up each product's price and snapshots it on the order line as `unitPrice`. The client never sends prices.
- The server calculates `lineTotal = unitPrice x quantity` and `grandTotal = sum(lineTotals)`.
- Duplicate product lines are merged (or rejected) so stock checks are accurate.
- New orders are saved as **Draft** and do not affect stock.
- `GET /api/orders` lists orders, showing customer, status, items and grand total.

### 4.3 Order Status

States: **Draft**, **Confirmed**, **Cancelled**.

| Action | From | To | Stock effect |
|---|---|---|---|
| Create | none | Draft | None |
| Confirm | Draft | Confirmed | Deduct each line's quantity |
| Confirm | Confirmed | Confirmed (no-op) | None (idempotent) |
| Confirm | Cancelled | Rejected, 409 | None |
| Cancel | Confirmed | Cancelled | Restore each line's quantity |
| Cancel | Draft | Cancelled | None |
| Cancel | Cancelled | Cancelled (no-op) | None (idempotent) |

### 4.4 Stock Rules

1. Draft orders never change stock.
2. Confirming deducts stock. Cancelling a Confirmed order restores it.
3. Insufficient stock rejects the confirmation with **409** and a message naming the product, the available stock and the requested quantity.
4. **Atomicity:** if any line fails, no line is deducted.
5. **Idempotency:** repeating Confirm or Cancel never adjusts inventory twice.
6. Stock can never go below 0, even under concurrent requests.

### 4.5 Full-Stack UI

- **Products page:** an add-product form and a table (name, SKU, price, stock).
- **Orders page:** a create-order form (customer name, dynamic item rows with product dropdown, quantity, live line total and Grand Total preview) and an orders table (status badge, items, total, Confirm and Cancel buttons shown according to status).
- Inline validation, plus toast or banner messages for API errors (duplicate SKU, insufficient stock).
- All data is fetched from the API on load, so it remains after refresh.

## 5. Technical Design

### 5.1 Architecture

- **Frontend:** React (Vite) SPA with `fetch` or axios and React Router (or two tabs).
- **Backend:** Express app with Mongoose, exported as a Vercel serverless function (`api/index.js`, `module.exports = app`) and also runnable locally via `app.listen`.
- **Database:** MongoDB Atlas (free M0, which is a replica set and supports transactions). Allow network access from `0.0.0.0/0` for Vercel.
- **Serverless note:** cache the Mongoose connection in a module-level variable so warm invocations reuse it.

### 5.2 Repo Layout

```
/client        React app (Vite)
/server        Express app, models, routes, controllers
/api/index.js  Vercel serverless entry that imports the server app
vercel.json    Rewrites /api/* to the function; SPA fallback
README.md
.gitignore     (.env, node_modules, dist)
.env.example   (names only)
```

### 5.3 Data Model

**Product**

```
{ name: String, sku: String (unique, uppercase), unitPrice: Number, stock: Number (int >= 0), createdAt }
```

**Order**

```
{ customerName: String,
  items: [{ product: ObjectId, sku, name, unitPrice, quantity, lineTotal }],
  grandTotal: Number,
  status: 'Draft' | 'Confirmed' | 'Cancelled',
  createdAt, confirmedAt, cancelledAt }
```

If using money as decimals, round to 2 places on the server. Alternatively store integer paise to avoid floating-point drift.

### 5.4 Stock Correctness Design (critical)

**Confirm** runs inside a MongoDB transaction (`session.withTransaction`):

1. Atomically claim the order: `Order.findOneAndUpdate({_id, status:'Draft'}, {status:'Confirmed'}, {session})`.
   - If nothing matches, load the order. If it is already Confirmed, return it unchanged (idempotent, no stock change). If it is Cancelled, return 409.
2. For each line: `Product.updateOne({_id, stock:{$gte:qty}}, {$inc:{stock:-qty}}, {session})`.
   - If `matchedCount` is 0, throw an insufficient-stock error. The transaction aborts, so the status claim and all prior deductions roll back.
3. Commit.

**Cancel** follows the same pattern:

1. Claim the order: `findOneAndUpdate({_id, status:'Confirmed'}, {status:'Cancelled'})`.
2. For each line: `$inc: { stock: +qty }`.
3. A Draft order is simply set to Cancelled with no stock change. A Cancelled order returns as a no-op.

Why this works: the conditional status update is a compare-and-set, so only one request can win the transition, which gives idempotency. The `stock >= qty` filter makes each deduction atomic and prevents negative stock. The transaction guarantees all-or-nothing.

### 5.5 REST API

| Method | Endpoint | Purpose | Success | Errors |
|---|---|---|---|---|
| GET | `/api/products` | List products | 200 | none |
| POST | `/api/products` | Create product | 201 | 400 invalid, 409 duplicate SKU |
| GET | `/api/orders` | List orders | 200 | none |
| GET | `/api/orders/:id` | Get one order | 200 | 404 |
| POST | `/api/orders` | Create Draft order | 201 | 400 invalid qty/customer/items, 404 unknown product |
| POST | `/api/orders/:id/confirm` | Confirm order | 200 | 404, 409 insufficient stock or cancelled |
| POST | `/api/orders/:id/cancel` | Cancel order | 200 | 404 |
| GET | `/api/health` | Health check | 200 | none |

Error format: `{ "error": "message", "details": { "field": "reason" } }`.

### 5.6 Environment Variables

| Name | Where | Purpose |
|---|---|---|
| `MONGODB_URI` | Vercel project settings and local `.env` | Atlas connection string |
| `PORT` | Local only | Local server port (optional) |
| `VITE_API_BASE_URL` | Client (optional) | Defaults to `/api` (same origin on Vercel) |

Never commit `.env`. Commit `.env.example` containing names only.

## 6. Deployment Requirements

1. Create a GitHub repository and push all source, with `.env` excluded by `.gitignore`.
2. Create an Atlas cluster and database user, and allow network access.
3. Import the GitHub repo in Vercel. Set the build command and output directory for the client (e.g. `cd client && npm install && npm run build`, output `client/dist`), and add `MONGODB_URI` in Project Settings, Environment Variables.
4. Deploy. Verify `GET /api/health` and that the UI loads on the public URL.
5. Run the live acceptance test below against the Vercel URL.

## 7. Live Acceptance Test (pass/fail)

| # | Step | Expected result |
|---|---|---|
| 1 | Create A: SKU-A, INR 250, stock 10. Create B: SKU-B, INR 500, stock 5. | Both listed |
| 2 | Create a duplicate SKU-A | Rejected with a duplicate-SKU error |
| 3 | Create a product with a negative price or stock | Rejected with a validation error |
| 4 | Create an order for A x 3 and B x 2 | Draft; Grand Total INR 1,750 (750 + 1,000); stock unchanged at A=10, B=5 |
| 5 | Confirm the order | Confirmed; stock A=7, B=3 |
| 6 | Confirm again | No change; stock stays A=7, B=3 |
| 7 | Create an order for B x 6 and confirm it | Rejected (insufficient stock); stock unchanged at A=7, B=3 |
| 8 | Order with quantity 0 or -1 | Rejected |
| 9 | Cancel the confirmed order from step 4 | Cancelled; stock A=10, B=5 |
| 10 | Cancel again | No change; stock stays A=10, B=5 |
| 11 | Refresh the page | All products and orders still present |
| 12 | Multi-line failure: order A x 1 + B x 6, confirm | Rejected; A is **not** deducted (atomicity) |

## 8. Non-Functional Requirements

- **Correctness:** no negative stock, no partial deductions, and no double adjustment under repeated or concurrent clicks.
- **Security:** no secrets in the repo; server-side validation on every endpoint (client validation is only a convenience); input trimmed and typed; CORS limited or same-origin.
- **Reliability:** user-friendly error messages; the UI disables buttons while a request is in flight to avoid double submits.
- **Performance:** a small dataset is assumed; a list endpoint response in under 1 second is acceptable.

## 9. Suggested Timeline (60 min)

| Phase | Time | Work |
|---|---|---|
| Planning | 5 min | This PRD, schema and API contract |
| Development | 40 min | Server models and routes (15), stock transitions and tests via curl (10), React forms and lists (15) |
| GitHub and Vercel | 10 min | Push, Atlas, env vars, deploy, smoke test |
| Demo | 5 min | Acceptance test and persistence check |

## 10. README Outline (deliverable)

- Project summary and tech stack
- Prerequisites (Node 18+, Atlas account)
- Local setup: clone, `npm install` in `/server` and `/client`, copy `.env.example` to `.env`, run both
- Environment variable names (no values)
- API endpoint summary
- Stock rules and how atomicity and idempotency are implemented
- Deployment steps for Vercel
- Live URL and repo URL

## 11. Submission Checklist

- [ ] GitHub repository URL (no `.env` or secrets in history)
- [ ] Live Vercel URL loads the UI and the API reaches MongoDB
- [ ] README with setup notes and environment variable names
- [ ] Acceptance test passes on the live URL
- [ ] Demo prepared: walk the flow, show the data in Atlas, refresh to show persistence, and explain the transaction and conditional-update logic in your own words

## 12. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Mongo transactions need a replica set | Use Atlas (replica set by default). Local fallback: the conditional-update pattern with a manual compensating rollback |
| Serverless cold starts or repeated connections | Cache the Mongoose connection globally |
| Atlas blocks Vercel IPs | Allow `0.0.0.0/0` in Network Access |
| `/api` routes 404 on Vercel | Correct `vercel.json` rewrites and the `api/index.js` entry |
| Float rounding in totals | Round to 2 decimals server-side, or use integer paise |
| Time overrun | Cut polish first; never cut stock rules, validation, or deployment |

## 13. Questions to Be Ready to Explain in the Demo

- Why is the price snapshotted on the order line?
- How does the conditional `findOneAndUpdate` on status prevent double deduction?
- What happens if line 2 of 3 lacks stock?
- How do you prevent negative stock with two simultaneous confirmations?
