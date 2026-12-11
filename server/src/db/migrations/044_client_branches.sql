-- Филиалы контрагента. Только добавление: существующие данные не меняются.
-- Откат: ALTER TABLE orders DROP COLUMN branch_id; DROP TABLE client_branches;
CREATE TABLE client_branches (
  id             serial PRIMARY KEY,
  client_id      int NOT NULL REFERENCES clients ON DELETE CASCADE,
  name           text NOT NULL,
  address        text,
  contact_person text,
  phone          text,
  phone_digits   text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX client_branches_name ON client_branches (client_id, lower(name));

ALTER TABLE orders ADD COLUMN branch_id int REFERENCES client_branches ON DELETE SET NULL;
CREATE INDEX orders_branch ON orders (branch_id);
