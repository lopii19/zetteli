# Zetteli

A shared shopping list and meal planner for households. The list syncs live between phones and keeps working offline in the supermarket. It knows which store sells what and what it cost there last time, it reads the prices off your digital receipts, and it puts the ingredients of the recipes you plan to cook on the list.

Zetteli is a web app you host yourself and install on your phone's home screen. One instance serves any number of households, kept apart in the database.

> [!NOTE]
> Zetteli is fully vibe coded: Claude, through Claude Code, wrote all of it. This is a first release and I haven't tested everything, so there are probably plenty of bugs. It works on my machine, but other setups may differ, and I have only tried it on Apple hardware. I live in Switzerland, and that is where Zetteli's focus lies: receipts are only tested from Migros, Coop and Kaufland, the chains I shop at.

<p align="center">
  <img src="docs/screenshots/list.png" width="260" alt="The shopping list in the Migros view, with prices, unit prices and a hint where another store is cheaper">
  <img src="docs/screenshots/plan.png" width="260" alt="The meal plan for the week, with planned recipes and ideas">
  <img src="docs/screenshots/recipe.png" width="260" alt="A recipe with its time, portions, cost per portion and nutrition">
</p>

## Features

### The shopping list

- Each household has one list, seen per store. A store's view shows what you buy there and what you can buy anywhere, with the categories in the order you walk through that store. The "All" view shows everything. A store can have an aisle no other store has.
- A checked item dims and stays where it was, so a mistaken tap is easy to undo. *Done shopping* ends the trip: the checked items leave the list, and their prices are recorded for that store. Whatever is still checked the next morning is cleared the same way.
- Quick add splits `2 lemons` or `milk 1 l` into amount, unit and product, finds the product in the plural too, and keeps the words after it as the note. A product already on the list gets the amount added. A household adds its own units, so `2 cans tomatoes` or `6er beer` work too.
- Removing an item, a store or a recipe asks nothing first; the toast offers to undo it for five seconds.
- Categories marked as usually at home, such as spices or oil, have their own screen for restocking, and their products start unchecked when a recipe's ingredients go on the list.

<p align="center">
  <img src="docs/screenshots/quick-add.png" width="260" alt="Quick add with an amount and a product typed in">
  <img src="docs/screenshots/trip.png" width="260" alt="The trip sheet after Done shopping, with what was bought and what it cost">
</p>

### Prices

- Each item shows what it cost at this store last time, its price per kg, litre or piece, and a hint such as "↓ Coop CHF 5.20" when another store was cheaper by unit price.
- An estimated total of what is left to buy sits under the title, where you see it without scrolling. It says when items without a price are missing from it.
- A store can have its own currency. Prices stay as they stood on the shelf and are converted at the latest rate (from [Frankfurter](https://frankfurter.dev/)) wherever they are compared or added up.
- For a store across the border, Zetteli can compare prices without VAT and show how far the receipt is from the minimum for the refund.
- Prices can be switched off for a store or for the whole household.

<p align="center">
  <img src="docs/screenshots/store-abroad.png" width="260" alt="A store in Germany: prices in euros, with the total without VAT for the refund">
  <img src="docs/screenshots/receipt.png" width="260" alt="A receipt being matched: one open line and two recognised">
</p>

### Receipts

The Migros, Coop and Kaufland apps hand out receipts as PDFs. On an iPhone, save the PDF from the store's app to Files; Zetteli picks it from there. Zetteli reads the PDF and turns each line into a price:

1. A line someone confirmed before is remembered, so from the second receipt on most lines match by themselves.
2. Otherwise the product's name is looked for in the line, also in the plural, at the end of a compound word (vine tomatoes written as one word still match tomatoes) or cut short, as receipts often print it.
3. What is left is mostly synonyms and brand names. If you set up an OpenAI-compatible API, a language model proposes products for these lines; otherwise you pick them by hand.

You confirm or change each match before the prices are saved. A receipt can also be added right when a trip ends, and anything you checked off that isn't on it goes back on the list.

### Recipes and the meal plan

- Paste a recipe's address and Zetteli reads its [schema.org Recipe](https://schema.org/Recipe) data, which most recipe sites publish. A TikTok's recipe comes from its caption. It is read once: Zetteli keeps its words and its photo, and the daily refresh leaves it alone. If you set up a language model, it reads the captions Zetteli finds no ingredients in.
- Every recipe is kept for offline use: ingredients, steps, portions, cooking time, nutrition and what a portion costs at your prices. Edit anything; once edited, the copy is yours and no longer refreshed, until you take the site's version again. Group recipes in folders.
- A plan entry is an idea, planned (on a day of the week if you like) or ready. It can be a recipe, a plain link or a note ("the curry from that Thai place"). Ideas show who added them.
- To shop for a recipe, pick the portions and check what you need, and the ingredients go onto the list. Zetteli learns which product an ingredient means, so it only asks the first time. Amounts add up when the units match.
- Once everything a planned recipe needs is bought, it turns ready. Cooking it moves it to the history.
- The history shows what you cooked and when, what you haven't had in a while, and what you cook most. The recipes screen suggests some of it.

<p align="center">
  <img src="docs/screenshots/recipes.png" width="260" alt="The recipes screen with suggestions and the recipe grid">
  <img src="docs/screenshots/ingredients.png" width="260" alt="A recipe's ingredients going onto the list, with one being matched to a product">
  <img src="docs/screenshots/history.png" width="260" alt="The history of what was cooked">
</p>

### Households, people and guests

- An instance keeps several households, each with its own stores, categories, products, prices, list, recipes and plan. Members can't see other households or tell that they exist. One person can be in several households, such as a flat share and a family.
- Any user can create a household. Admins manage members, stores and categories; everyone does everything else.
- Holiday guests join by a link: they type a name and are in, without an account, until the stay's last day.
- People sign in through your OpenID Connect provider (such as Authentik) or with local users and passwords. Sessions last 30 days, so nobody gets signed out in the supermarket.
- Each household has an accent colour, and so does each person. There are light and dark themes, a left-handed layout, and the app speaks English, German and Portuguese.

<p align="center">
  <img src="docs/screenshots/settings.png" width="260" alt="The settings with the household, its accent colour and the price switch">
</p>

### Offline and live

Every phone keeps a full copy of its household's data and works without a connection. Changes queue on the phone and sync once it's back online. When someone checks off an item in the same store, the other phones show it at once. Install the app to the home screen: Safari deletes a website's data after seven days without a visit, but not a home-screen app's.

## Why Zetteli

Zetteli grew out of my frustration with [Grocery](https://www.smartgrocery.app/) ([App Store](https://apps.apple.com/us/app/grocery-smart-grocery-list/id1195676848)) by Conrad Stoll, an iOS shopping list built on Apple Reminders:

- Stores, with a Reminders list behind each, worked fine but weren't great. With a shared list it was never clear when a store was part of it and when it wasn't.
- Syncing planned recipes between people was flaky.
- Pantry stock and best-before dates aren't for me. They add overhead every time I use or plan something, and I got little out of them.
- The recipe import didn't do enough for me.

I still love Grocery, and I'd still use it today if it weren't for Zetteli. The way it learns a store's layout and orders the list to match is great, but I end up shopping by category anyway.

Zetteli keeps Grocery's look and its idea of stores: the dark screen with a yellow accent, large titles, categories as small headers, the round add button, and a view per store with its own aisle order. It leaves out the learned item order, pantry stock and best-before dates, and adds what I missed: sync on a server I run myself, a sturdier recipe import, prices across stores and currencies, and receipt import. Zetteli is not affiliated with Grocery or its developer.

## The name

*Zetteli* (roughly "TSET-eh-lee") is Swiss German for a small slip of paper, the kind the shopping list goes on before you go *poschte*, Swiss German for grocery shopping. Zetteli is that slip for the whole household, on everyone's phone at once.

## Running it

Zetteli runs from one image with Postgres beside it, under Docker Compose or in Kubernetes with its Helm chart. [deploy/README.md](deploy/README.md) explains both and lists the configuration.

## Development

Needs Go, Docker and [watchexec](https://github.com/watchexec/watchexec); the browser tests need Node.

```sh
make dev         # Postgres on port 5433 and the app on http://localhost:8080, restarted on every change
make test        # the Go and JavaScript tests, against the same Postgres
make e2e         # the app in WebKit as an iPhone, on a new database with the seed; not run in CI
make screenshots # the screenshots in this README, taken the same way
make reset       # an empty development database
```

`make dev` loads [dev/seed.sql](dev/seed.sql), a made-up household, into an empty database: sign in as `anna` (admin) or `ben` (member), with the name as password.

The server is Go with `net/http` and Postgres through `pgx`. The UI is plain JavaScript with no build step, a service worker and IndexedDB. More in the docs:

- [docs/decisions.md](docs/decisions.md): what we decided and why
- [docs/domain-model.md](docs/domain-model.md): households, products, prices, the list and the recipe plan
- [docs/ideas.md](docs/ideas.md): ideas for what could come next

## Contributing

Bug reports help most right now. [Open an issue](https://github.com/lopii19/zetteli/issues) with what you did, what happened instead, and your setup: phone and browser, and how you run the server.

Pull requests are welcome. For anything bigger than a fix, open an issue first so we can agree on the approach. Before you push, run `make test`, and `make e2e` if you changed the UI. CI checks `gofmt` and `go vet` and runs the Go and JavaScript tests. Contributions are licensed under the AGPL-3.0, like the rest of Zetteli.

## License

[AGPL-3.0](LICENSE)
