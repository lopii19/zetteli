# Roadmap

Each step works end to end and is merged to `main` before the next one starts. From step 2 on, each step starts as a failing feature test.

Steps 1 to 7 are built. The first release, deploying to the homelab at the end of step 5, is open; see [Next](#next).

1. Mockup: A clickable HTML prototype in a phone frame with made-up data: the list in the "All" and a store view, quick add, an item's price history, adding a recipe to the list, the meal plan with history, a recipe's detail, a store's category order, and the receipt review. It settles the look and the flows before any code. Done: the [mockup](https://example.com/mockup).
2. Skeleton: Go app, Postgres, migrations, login with OIDC and local users, households with row-level security. Ported from commonwealth. Done: <https://github.com/lopii19/ration/pull/1> (Households sign in and keep their members apart).
3. The list, online: Stores, categories, products, the list, store views, checking off, "Done shopping" and the morning cleanup. Done: <https://github.com/lopii19/ration/pull/2> (The list works online, with store views, quick add and done shopping).
4. Offline and sync: Service worker, IndexedDB, the operation queue, the change log and server-sent events. Done: <https://github.com/lopii19/ration/pull/5> (The list works offline and syncs live between phones).
5. Prices: Entering prices, unit prices, the cheapest-store hint, the total and trips, store currencies with daily exchange rates, and the VAT refund switch. First release, deployed to the homelab: from here we shop with Ration instead of Grocery. Built: <https://github.com/lopii19/ration/pull/6> (Prices: what things cost where, in the store's currency and without VAT abroad). The release is open.
6. Recipes: Recipe sources and URL import, the plan with its states, adding ingredients to the list with ingredient mappings, the cooking history. Done: <https://github.com/lopii19/ration/pull/7> (Recipes and the plan: import, ingredients to the list, ready when bought).
7. Receipts: PDF import for Migros, Coop and Kaufland, matching against trips by remembered matches, product names and, where set up, a language model over LiteLLM. Done: <https://github.com/lopii19/ration/pull/8> (Receipts: read the chains' PDF, match the lines, save the prices).

## Next

1. Release: `k8s/workloads/ration` on the homelab's `workload` chart with a CNPG database, behind the Authentik proxy with its session at 30 days, as [decisions.md](decisions.md#hosting) describes. Ration needs HTTPS egress to `api.frankfurter.dev`, to the recipe site and, for receipts, to LiteLLM. Check there the open question whether the service worker and the event stream work behind the proxy. Then we shop with Ration instead of Grocery.
2. Receipts: before setting `RATION_LLM_URL`, run the language model over a few real receipts' open lines through the homelab's LiteLLM, and keep it only if it matches them better than by hand.
