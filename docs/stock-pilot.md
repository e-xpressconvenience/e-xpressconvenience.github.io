# Xpress shared inventory pilot

The Stock desk is for approved staff at a physical branch. Xpress and a merchant use the same stock record. Each branch maps its local SKU or barcode to exactly one Xpress product ID and variant. A separate Xpress warehouse uses a different branch. Never copy the partner's shelf count into a second location.

## Before taking orders

1. Agree on the branch, the Xpress operator and the merchant staff. Verify each Supabase Auth user ID through a trusted channel. Membership is assigned in the database. A customer profile, admin label or self-selected role grants no inventory rights.
2. Choose **shared** only if every register can wait for the stock decision, or the cashier will use the phone screen before payment. Choose **allocated** for delayed feeds, offline tills and shops that cannot check each sale. Physically label and separate the allocated units. Only count those units in the Stock desk. Allocated stock cannot be sold using the counter action.
3. Confirm the local SKU, exact pack or size, Xpress product ID and label. Use the exact catalogue ID, never a search group. Use `standard` for products without a selectable option. For selectable options use the customer's exact agreed variant, such as `UK 7`. Keep separate sizes and colours separate. Do not reuse codes for different goods.
4. Use the database setup below. The operator signs in at `stock.html`. The shop counts physical units including units in open holds. An approved count is required before the first online reservation, and again after 24 hours. Use a new count after verified deliveries, returns or write-offs.
5. Run a last-unit test with the shop before enabling real sales. Verify that the second channel refuses, a cancelled hold restores availability, a repeated receipt deducts once and a disconnected register stops. Use a dedicated test branch in a staging environment for rehearsal.

### Database setup for the owner

The SQL migration in this branch is already installed on the Xpress project. For another Supabase environment, review/apply the stock migration once, change only the public project URL and publishable key in `assets/stock-api.js`, and verify this project's grants. Keep the private schema out of PostgREST. All five tables use RLS with no client policies by design. Client access goes through two authenticated RPCs. Do not grant direct table access.

Run the following only in a trusted database console after replacing every example value. Keep actual IDs, branch data, access tokens and credentials outside the repository.

```sql
begin;
do $setup$
declare
  branch uuid;
  operator_id uuid := '<verified Xpress auth UUID>';
  merchant_id uuid := '<verified shop auth UUID>';
begin
  insert into xpress_stock.shops(name,mode)
    values ('<branch name>', 'allocated') returning id into branch;
  insert into xpress_stock.members(shop_id,staff_id,duty)
    values (branch,operator_id,'xpress'),(branch,merchant_id,'merchant');
  insert into xpress_stock.items(shop_id,sku,product_id,variant,label,enabled)
    values (branch,'<merchant sku>','<Xpress catalogue id>','standard','<name and pack>',true);
  update xpress_stock.shops set active=true where id=branch;
end $setup$;
commit;
```

The mode in this example is allocated. Use shared only after checking the pre-sale workflow. A connected register needs a dedicated verified account with duty `till` at that branch. The till can submit physical counts and sales. Only Xpress staff can reserve, complete and release Xpress orders. All actors must have an active assignment. Disable access by removing that assignment. Resolve outstanding holds before disabling a branch or SKU. Never use a service key on a device.

## Staff workflow

- A basket opens a WhatsApp draft with a stock reference. A draft reserves nothing. After the customer accepts a quote, choose the correct branch in Stock desk. Select **Match a WhatsApp quote** and paste only the stock section. Verify each product, variant and quantity against the request. If no exact match exists, agree the exact variant first. Never assume a substitute. The tool cannot infer sizes or treat an advertised price as stock.
- **Reserve for 15 minutes** is one transaction for all lines at one branch. Set the items aside. Confirm the reference and expiry with the customer. Complete the sale once at acceptance and release a cancelled hold. An expired reference cannot be revived. If a payment arrives late, stop and reconcile before fulfilling or refunding. This system does not collect or verify payments.
- Merchants see active holds and the remaining balance. For a walk-in sale, select **Counter sale**, enter a unique receipt reference and quantities, and wait for approval before issuing the goods. Keep the reference stable across retries. A repeat response is a reconciliation signal. Do not issue the same receipt twice.
- A recount below held stock flags that item for review and blocks sales and new holds. Contact Xpress, reconcile reservations and enter a fresh count. Older count versions are refused. The screen refreshes about every 15 seconds and after actions. The database checks current stock on every write.
- No network or uncertain response means stop and reconcile the original reference. Do not enter a different ID to work around a timeout. Use references without personal information. If a shop sells separately without consulting Xpress, the software cannot prevent double selling.
- The legacy Delivery Centre can still create transport requests independently. It does not submit inventory sales. Do not use it as product confirmation. The pilot does not automatically debit a paid web checkout, split atomic holds across merchants, or send WhatsApp messages.

## Till integration

Use `integrations/till.mjs` as a vendor adapter. Supply the project URL, public key, branch ID and a function that obtains a valid staff access token. A real register must call it synchronously before finalising the receipt. Keep a durable receipt log at the register. Prefix the receipt with the terminal and business date, so it is unique across the whole branch. Do not send both a till sale and a manual phone sale for the same goods.

```js
const till = connectTill({shopId, projectUrl, publishableKey, getAccessToken});
const branch = await till.inventory();
const decision = await till.sale(receiptId, [{sku: scannedCode, qty: 1}]);
if (!decision.approved) return reconcileReceipt(receiptId);
```

A thrown error must also stop the sale. If the till cannot finalise payment after approval, investigate the receipt, verify physical stock and submit a fresh count under supervision. Never restore quantities by sending a cached snapshot. For an actual count, read the item version **before** counting, then call `till.count(countId, sku, physicalTotal, version)`. A delayed feed is not a source for that number.

### RPC contract

Use POST under `/rest/v1/rpc/` with the project publishable key and staff bearer token.

| Endpoint | Request | Result |
| --- | --- | --- |
| xp_stock_read | Empty object | Branches, per-SKU on-hand, reserved, freshness, review flag, versions, active holds and recent movement history |
| xp_stock_move | p_shop, p_action, p_ref, p_lines | State, reference, replay indicator and hold expiry when relevant |

Use `hold` or `sale` with 1–100 unique SKU lines containing sku and positive integer qty. For `count`, include version on each line, with zero permitted for qty. For `confirm` or `cancel`, supply the hold reference and an empty array. The server uses the original lines. References are scoped by shop and operation kind. Do not reuse a web quote as a second counter receipt.

Stock changes serialize per shop under READ COMMITTED. A rejected line rolls back the entire request. Holds use the server clock after locking and stop counting automatically at expiry. No background timer is needed. Confirmed sales consume physical stock exactly once. Only approved operators may close a hold.

## Verification

Run `node --test tests/stock-match.test.cjs tests/till.test.mjs`. Run `node tests/stock.test.cjs` on a disposable local PostgreSQL 17 cluster with pg 8.16.3 available to Node and PGUSER, PGPORT and PGPASSWORD configured. It uses loopback, creates a scratch database, simulates Supabase roles and removes the scratch database. The local cluster may retain the two test roles. The hosted SQL test in `tests/stock-smoke.sql` must run as a single transaction including its final rollback. It adds no customer accounts or real orders.
