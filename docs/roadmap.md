# Roadmap

What is planned and not built yet. What is built is in the [releases](https://github.com/lopii19/zetteli/releases). Each step works end to end, starts as a failing feature test and is merged to `main` before the next one starts.

1. Receipts: before setting `ZETTELI_LLM_URL`, run the language model over a few real receipts' open lines, and keep it only if it matches them better than by hand.
2. Shelf prices from Migros and Coop: Zetteli fetches what a product costs at the two chains today, so that the list shows a price for what was never bought there and the cheapest-store hint compares current prices. Neither chain offers a public API. The open-source swissgroceries-mcp reads the endpoints their web shops use, and whether those answer a server rather than a browser is not tested. Still to decide: how a product is tied to a chain's article, and how often the prices are fetched.
3. Aktionen on the shopping list: an item whose product is on promotion at Migros or Coop this week shows the promotion price and its last day on the list. It builds on the shelf prices.
