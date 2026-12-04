# Ideas

Nothing here is planned yet. Which idea comes next depends on data I still have to collect from using Zetteli. What is built is in the [releases](https://github.com/lopii19/zetteli/releases).

## Receipts from any store

Zetteli reads only the PDF receipts of Migros, Coop and Kaufland, with a parser for each chain's layout. A language model could turn any receipt, a PDF or a photo, into lines that are then matched like the others. How reliably it reads them and what it costs per receipt is still open.

## The language model on real receipts

The language model already proposes products for receipt lines nothing else matches (`ZETTELI_LLM_URL`). Whether it matches them better than members do by hand has not been measured.

## Shelf prices from Migros and Coop

Zetteli would fetch what a product costs at the two chains today. The list could then show a price for something never bought there, and the cheapest-store hint could compare current prices. Neither chain offers a public API. The open-source swissgroceries-mcp reads the endpoints their web shops use, and nobody has tested whether those answer a server rather than a browser.

## Promotions on the list

An item on promotion at Migros or Coop this week would show the promotion price and its last day. This needs the shelf prices first.
