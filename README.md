# Inventory & Sales Order Web App (MERN)

A full-stack inventory and sales order management application built with **React (Vite)**, **Node.js**, **Express**, and **MongoDB (Mongoose)**, structured for local development and **Vercel** serverless deployment.

## Tech Stack

- **Frontend:** React 18, React Router, Vite (`client/`)
- **Backend:** Node.js, Express, Mongoose (`server/`)
- **Serverless Entry:** Vercel Node Function (`api/index.js`)
- **Database:** MongoDB Atlas (M0 replica set for ACID transactions)

## Prerequisites

- Node.js 18+ (tested with Node 24)
- A MongoDB Atlas cluster (free M0 tier works out of the box) or local MongoDB instance

## Repository Layout

```text
client/         React (Vite) SPA
server/         Express app, Mongoose models, controllers, routes, tests
api/index.js    Vercel serverless function entry exporting the Express app
vercel.json     Vercel install/build config and /api + SPA rewrites
.env.example    Required environment variable names (no secrets)
```

## Local Setup

1. Clone the repository and install dependencies in both `/server` and `/client`:

   ```bash
   cd server
   npm install
   cd ../client
   npm install
   ```

2. Create a `.env` file in the repo root (or in `server/.env`) from `.env.example`:

   ```bash
   cp .env.example .env
   ```

   Fill in your MongoDB Atlas connection string.

3. Run the backend and frontend in separate terminals:

   ```bash
   # Terminal 1 (API server on http://localhost:5000)
   cd server
   npm run dev

   # Terminal 2 (Vite dev server on http://localhost:5173, proxies /api to :5000)
   cd client
   npm run dev
   ```

4. Run the automated backend integration tests (spins up an in-memory MongoDB replica set):

   ```bash
   cd server
   npm test
   ```

## Environment Variables

Do **not** commit `.env` files. Only variable names are listed below:

| Name | Where | Purpose |
|---|---|---|
| `MONGODB_URI` | Server `.env` / Vercel Project Settings | MongoDB connection string |
| `PORT` | Server `.env` (optional, default `5000`) | Local Express server port |
| `VITE_API_BASE_URL` | Client `.env` (optional, default `/api`) | API base URL (same-origin `/api` on Vercel) |
| `CORS_ORIGIN` | Server `.env` (optional) | Comma-separated allowed origins if frontend is hosted separately |

## API Endpoints

| Method | Endpoint | Purpose | Success | Errors |
|---|---|---|---|---|
| `GET` | `/api/health` | Health & DB status check | `200` | `500` |
| `GET` | `/api/products` | List all products | `200` | — |
| `POST` | `/api/products` | Create product | `201` | `400` invalid fields, `409` duplicate SKU |
| `GET` | `/api/orders` | List all orders | `200` | — |
| `GET` | `/api/orders/:id` | Get a single order | `200` | `400` invalid ID, `404` not found |
| `POST` | `/api/orders` | Create a Draft order (server snapshots prices) | `201` | `400` invalid payload, `404` unknown product |
| `POST` | `/api/orders/:id/confirm` | Confirm Draft order & deduct stock | `200` | `404` not found, `409` insufficient stock or cancelled |
| `POST` | `/api/orders/:id/cancel` | Cancel Draft or Confirmed order (restores stock if Confirmed) | `200` | `404` not found |

Error responses follow `{ "error": "message", "details": { "field": "reason" } }`.

## Stock Rules, Atomicity, and Idempotency

- **Price Snapshotting & Server Totals:** On order creation (`POST /api/orders`), the server looks up each product's `unitPrice`, merges duplicate product lines, snapshots `unitPrice`, and calculates `lineTotal` and `grandTotal` using integer paise arithmetic to avoid floating-point drift. New orders always start in `Draft` and do not touch stock.
- **Confirm (`Draft -> Confirmed`):** Runs inside a MongoDB transaction (`session.withTransaction`):
  1. Atomically claims the order with `Order.findOneAndUpdate({ _id, status: 'Draft' }, { $set: { status: 'Confirmed', confirmedAt } })`. If already `Confirmed`, returns `200` with no stock adjustment (idempotent). If `Cancelled`, returns `409`.
  2. For each line item, runs `Product.updateOne({ _id, stock: { $gte: qty } }, { $inc: { stock: -qty } })`. If `matchedCount === 0`, throws a `409` insufficient-stock error, aborting the transaction and rolling back both the status claim and any earlier line deductions (atomicity + no negative stock under concurrency).
- **Cancel (`Confirmed -> Cancelled` or `Draft -> Cancelled`):**
  - Claims `Confirmed` first and restores each line via `$inc: { stock: +qty }` inside the transaction.
  - Otherwise claims `Draft` and marks it `Cancelled` with no stock change.
  - Repeated cancel calls on a `Cancelled` order return `200` unchanged (idempotent).

## Deployment (GitHub + Vercel + MongoDB Atlas)

1. Push this repository to GitHub (ensure `.env` is ignored by `.gitignore`).
2. In **MongoDB Atlas**, create an M0 cluster, create a database user, and allow network access (`0.0.0.0/0` for Vercel serverless functions).
3. In **Vercel**, import the GitHub repository:
   - `vercel.json` configures installing both `/server` and `/client`, building `/client/dist`, and routing `/api/*` to `/api/index.js`.
   - Add `MONGODB_URI` in **Project Settings -> Environment Variables**.
4. Deploy and verify `GET https://<your-app>.vercel.app/api/health` returns `{ "ok": true, "db": "connected" }`.

## Links

- **Live URL:** `<add-vercel-url-after-deploy>`
- **Repository URL:** `<add-github-repo-url>`
