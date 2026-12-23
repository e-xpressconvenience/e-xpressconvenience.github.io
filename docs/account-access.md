# Xpress accounts

Use **My account** on the storefront or **Account** in app mode. Every person uses a separate email and password. Confirm the email, then sign in. Staff can still shop. Use **Sign out** before handing a device to another person. The basket and WhatsApp quote history belong to the browser. Avoid using shared devices for personal quotes.

## Initial administrator

Once only, the project owner reserves their chosen address privately in Supabase. Use the SQL editor after replacing the placeholder. Never commit an address, password, verification code or service key to the website.

```sql
insert into xp_portal.owner_reservation(email)
select lower(btrim('<owner email>'))
where not exists (select from public.profiles where role='admin')
on conflict do nothing
returning singleton;
```

A single true result confirms the reservation. An empty result means no change. Check the existing owner setup privately before taking further action. The owner creates a customer account with that email, follows the confirmation link, then opens My account. The database checks the verified identity before assigning access. Website visitors cannot choose admin. Keep email confirmation enabled and check that email delivery and the account page redirect are configured before inviting staff.

## Staff and shoppers

- Shoppers see their own delivery orders. WhatsApp quotes stay separate. A quote does not reserve stock.
- New partners choose Merchant application or Rider application from the menu. Existing customers can use **Partner access**. Confirm the person's identity and shop independently before approval.
- For merchants, create the shop under **Shops** and select it under **People** before approving. Other staff at the same shop should apply individually. Check the selected shop name and location. Review [stock setup](stock-pilot.md) before enabling sales.
- Approved riders use **Open rider dashboard** to manage availability and delivery assignments. Complete or reassign open deliveries before removing rider access.
- Use **People** to decline or remove staff access. The person retains their customer account. Refresh the dashboard after a decision.
- Sales show recent line items. Online fees are estimates based on terms and prices recorded for that shop at the time of sale. Missing values appear as pending. No money is collected or paid out here.

## Website editing

In **Website**, edit the homepage text, delivery and about information, WhatsApp number or existing product names and prices. Select **Add to draft** for each product. Check the preview and **Save draft**. **Publish saved draft** makes it public. Restore a previous version as a draft and publish it to roll back. The separate price under **Shops** is for merchant reporting. Changing it does not change the public catalogue.

## Verification

Use Node with pg 8.16.3 and jsdom 26.1.0 available. Run `node --test tests/portal-ui.test.cjs tests/stock-match.test.cjs tests/till.test.mjs`. Run `node tests/accounts.test.cjs` and `node tests/stock.test.cjs` on a disposable local PostgreSQL 17 server with PGUSER, PGPORT and PGPASSWORD configured. The tests use synthetic identities. They do not send verification emails or test a physical till.
