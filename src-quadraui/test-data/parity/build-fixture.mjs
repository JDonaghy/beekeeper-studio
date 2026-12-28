#!/usr/bin/env node
// Rebuilds `fixture.sqlite`, the one database every parity-shots screen
// opens, so both apps render the exact same tables/rows. Run this again
// only when the fixture itself needs to change -- the file it writes is
// committed, so `parity-shots` doesn't need Node's `node:sqlite` (or this
// script) at capture time.
//
//     node test-data/parity/build-fixture.mjs

import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixture.sqlite");

const db = new DatabaseSync(OUT_PATH);

db.exec(`
  drop view if exists recent_orders;
  drop table if exists orders;
  drop table if exists customers;

  create table customers (
    id integer primary key,
    name text not null,
    email text not null,
    created_at text not null
  );

  create table orders (
    id integer primary key,
    customer_id integer not null references customers(id),
    total_cents integer not null,
    status text not null
  );

  create unique index customers_email on customers(email);
  create index orders_customer_status on orders(customer_id, status desc);

  create trigger orders_status_check
    before update of status on orders
    when new.status not in ('pending', 'shipped', 'delivered')
    begin
      select raise(abort, 'unknown order status');
    end;

  create view recent_orders as
    select orders.id as order_id, customers.name as customer_name, orders.total_cents, orders.status
    from orders
    join customers on customers.id = orders.customer_id
    order by orders.id desc;
`);

const insertCustomer = db.prepare("insert into customers (id, name, email, created_at) values (?, ?, ?, ?)");
const customers = [
  [1, "Ada Lovelace", "ada@example.com", "2026-01-12"],
  [2, "Alan Turing", "alan@example.com", "2026-02-03"],
  [3, "Grace Hopper", "grace@example.com", "2026-02-20"],
  [4, "Katherine Johnson", "katherine@example.com", "2026-03-01"],
  [5, "Margaret Hamilton", "margaret@example.com", "2026-03-14"],
];
for (const row of customers) insertCustomer.run(...row);

const insertOrder = db.prepare("insert into orders (id, customer_id, total_cents, status) values (?, ?, ?, ?)");
const orders = [
  [1, 1, 1999, "paid"],
  [2, 1, 4599, "paid"],
  [3, 2, 999, "refunded"],
  [4, 3, 12999, "paid"],
  [5, 4, 2599, "pending"],
  [6, 5, 7499, "paid"],
  [7, 2, 3199, "pending"],
  [8, 3, 599, "paid"],
];
for (const row of orders) insertOrder.run(...row);

db.close();

console.log(`Wrote ${OUT_PATH}`);
