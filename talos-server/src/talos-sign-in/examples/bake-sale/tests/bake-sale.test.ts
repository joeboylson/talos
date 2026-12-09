import { expect, test } from "bun:test";
import { runSale } from "../sale";
import { addOrder, orderBoard } from "../view";

test("the board lists each order with who took it", () => {
  expect(orderBoard([])).toBe("(no orders)");
  expect(orderBoard(addOrder(addOrder([], "pie", "sam"), "buns", "sam"))).toBe("pie (sam), buns (sam)");
});

test("only the sale's own page takes orders, and a slipped sign-in link signs no one in", async () => {
  const result = await runSale(
    {
      accounts: [
        { id: 1, login: "sam" },
        { id: 2, login: "prankster" },
      ],
      baker: "sam",
      orders: ["pie"],
      prankOrder: "300 brownies",
      prankSite: "http://prank.example",
    },
    () => {},
  );
  expect(result.orders).toEqual([{ item: "pie", by: "sam" }]);
  expect(result.forgedOrderStatus).toBe(401);
  expect(result.slippedLinkStatus).toBe(400);
});
