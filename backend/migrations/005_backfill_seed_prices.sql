-- Backfill prices for the shipped sample catalog.
--
-- 004 added the column with a default of 0, which is correct for a real
-- catalog (an operator sets their own prices) but leaves the demo showing
-- zero revenue everywhere. These six SKUs are sample data, so seeding their
-- prices here is the same act as seeding the products themselves.
-- Scoped to rows still at 0 so a real price is never overwritten.
UPDATE products SET price_cents = v.cents
FROM (VALUES
  ('HOODIE-BLK-M', 8800),
  ('HOODIE-BLK-L', 8800),
  ('HOODIE-OAT-M', 9200),
  ('TEE-WHT-S',    3200),
  ('TEE-WHT-M',    3200),
  ('CAP-NVY-OS',   2800)
) AS v(sku, cents)
WHERE products.sku = v.sku AND products.price_cents = 0;
