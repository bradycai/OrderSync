-- Unit price, in minor units (cents) so money is never a float.
--
-- Without it the dashboard can only count orders, which is the least
-- interesting question an operations tool can answer. With it the same
-- aggregates yield revenue, average order value, and which channel is
-- actually worth the shelf space.
ALTER TABLE products ADD COLUMN price_cents integer NOT NULL DEFAULT 0;
