# Roadmap

Each step works end to end and is merged to `main` before the next one starts. From step 2 on, each step starts as a failing feature test.

1. Mockup: A clickable HTML prototype in a phone frame with made-up data: the list in the "All" and a store view, quick add, an item's price history, adding a recipe to the list, the meal plan with history, a recipe's detail, a store's category order, and the receipt review. It settles the look and the flows before any code.
2. Skeleton: Go app, Postgres, migrations, login with OIDC and local users, households with row-level security. Ported from commonwealth.
3. The list, online: Stores, categories, products, the list, store views, checking off, "Done shopping" and the morning cleanup.
4. Offline and sync: Service worker, IndexedDB, the operation queue, the change log and server-sent events.
5. Prices: Entering prices, unit prices, the cheapest-store hint, the total and trips, store currencies with daily exchange rates, and the VAT refund switch. First release, deployed to the homelab: from here we shop with Ration instead of Grocery.
6. Recipes: Recipe sources and URL import, the plan with its states, adding ingredients to the list with ingredient mappings, the cooking history.
7. Receipts: PDF import for Migros and Coop, matching against trips with LiteLLM, remembered matches.
