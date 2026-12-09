import { createBrowser } from "../kit/browser";
import { startSite } from "../kit/site";
import { ORDER_PARAM, addOrder, describeStep, orderBoard, type Order, type Sale } from "./view";

// The bake sale's order board: anyone signed in reads it, but taking an order
// changes something, so it needs a request from the sale's own page.
export const runSale = async (sale: Sale, say: (line: string) => void) => {
  let orders: Order[] = [];
  const site = startSite({
    accounts: sale.accounts,
    mayJoin: async () => true,
    routes: {
      "/": async (_request, person) => new Response((await person.read()) ? orderBoard(orders) : "Sign in to see the orders."),
      "/order": async (request, person) => {
        const baker = await person.readTrusted();
        if (!baker) return new Response("Orders only from the sale's own page.", { status: 401 });
        orders = addOrder(orders, new URL(request.url).searchParams.get(ORDER_PARAM) ?? "", baker.displayName);
        return new Response(`Taken: ${orderBoard(orders)}`);
      },
    },
  });
  const step = async (what: string, response: Promise<Response>) => {
    const answer = await response;
    say(describeStep(what, answer.status, await answer.text()));
    return answer.status;
  };
  const orderUrl = (item: string) => `${site.origin}/order?${ORDER_PARAM}=${encodeURIComponent(item)}`;

  const baker = createBrowser();
  await baker.visit(site.github.logInUrl(sale.baker));
  await step(`${sale.baker} signs in`, baker.visit(`${site.origin}/sign-in`));
  for (const item of sale.orders) await step(`${sale.baker} takes an order`, baker.visit(orderUrl(item), { method: "POST" }));

  const forgedOrderStatus = await step(
    `a prank page posts an order with ${sale.baker}'s cookie`,
    baker.visit(orderUrl(sale.prankOrder), { method: "POST", fromOrigin: sale.prankSite }),
  );

  // The prankster starts a sign-in as themself, stops at GitHub's way back,
  // and slips that link to the baker, hoping to sign the baker in as them.
  const prankster = createBrowser();
  await prankster.visit(site.github.logInUrl("prankster"));
  const toGithub = (await prankster.visit(`${site.origin}/sign-in`, { stopAtRedirect: true })).headers.get("location") ?? "";
  const wayBack = (await prankster.visit(toGithub, { stopAtRedirect: true })).headers.get("location") ?? "";
  const slippedLinkStatus = await step(`${sale.baker} opens the prankster's sign-in link`, baker.visit(wayBack));

  await step(`${sale.baker} looks at the board`, baker.visit(`${site.origin}/`));
  site.stop();
  return { orders, forgedOrderStatus, slippedLinkStatus };
};
