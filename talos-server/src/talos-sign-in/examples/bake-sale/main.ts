// bake-sale: an order board only the sale's own page can add to.
// Run from the repo root: make example EXAMPLE=bake-sale
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runSale } from "./sale";
import type { Sale } from "./view";

const sale = JSON.parse(readFileSync(join(import.meta.dir, "data", "sale.json"), "utf8")) as Sale;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runSale(sale, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "orders.json"), `${JSON.stringify(result.orders, null, 2)}\n`);
