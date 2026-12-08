# Kawansela Operations

The operator dashboard at `dashboard.kawansela.com` starts at Kasir. Operators record drinks sold and choose Tunai or QRIS. Pengaturan opens the daily summary, stock and production, recipes, sales reports, and day closing. Master accounts manage locations, users, recipes, and reporting.

- Supabase Auth and location memberships scope access to each operator's cart.
- Production uses the current recipe and counts stock in batches. Ingredients use their configured operator units. Sales consume usable batches in FIFO order and deduct the matching cup and lid.
- The cashier validates menu pricing on the server, records the sale and stock changes together, and uses request IDs for safe retries.
- QRIS records the payment method after the operator receives payment. The cashier does not initiate or verify a QRIS transfer.
- Stock corrections and discarded batches retain their audit and sales history.

## Deployment

1. Apply the Supabase migrations in order. Keep prior migrations for existing records and database history.
2. Configure the variables in `.env.example` in Vercel. Keep server credentials private.
3. Configure Supabase Auth redirects for `https://dashboard.kawansela.com/**`.
4. Attach `dashboard.kawansela.com` to the existing dashboard project.
5. Run `npm run typecheck`, `npm test`, and `npm run build`.
