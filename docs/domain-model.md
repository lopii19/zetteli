# Domain model

What Zetteli stores and the rules that connect it. The decisions behind it are in [decisions.md](decisions.md).

## Entities

| Entity | What it is |
| --- | --- |
| Household | What everything below belongs to: a name, a currency, a time zone, whether it follows prices, an accent colour and members, each of whom can see it in a colour of their own. An instance keeps several, each apart from the others. An admin can archive or delete it, and each member can hide it from their own list. |
| User | A login (OIDC subject or local user), or a guest of a stay, who has none, with a language, a hand and the colour the others see them in, a member of zero or more households with a role in each (admin or member). A member leaves a household by themselves; an admin removes anyone. |
| Stay | A household's invitation to guests, such as for a holiday: a name, a last day and the token of its link. Whoever opens the link becomes a guest by typing a name. The stay and its guests are deleted when an admin ends it or its last day is over. |
| Store | Where a household shops, such as Migros or Ikea. Has its own order of the categories, the household's categories it does not have, a currency, by default the household's, and a switch for whether its prices are followed. A store abroad can have a VAT refund switch with a reduced and a standard rate and the minimum amount per receipt. |
| Category | An aisle or area, such as fruit and vegetables. Belongs to the household, or to one store as an aisle only it has, with a default order for the "All" view. A new household starts with a default set it can edit. Has a VAT rate, reduced or standard. The household's categories have a name each, and so do one store's aisles; a store's aisle may have the name of a category or of another store's aisle. When its store goes, an aisle stays as a category, or goes into the category of its name, with its products. |
| Product | Something the household buys: a name, a category, zero or more stores (none means any store), how often it was put on the list, a usual package (amount and unit, such as 500 g), a staple flag, a VAT rate (reduced or standard, by default from its category), what one piece weighs, if known, and whether it is sold loose, by weight. |
| Unit | A unit of the household's own for the amounts on its list, such as "Dose" or "6er": a name of one word and, where every product has the same, what one holds, such as 6 pieces. Any member adds, changes and deletes units. |
| Ingredient mapping | An ingredient name as a recipe writes it ("Zwiebeln", "rote Zwiebel") and the product it means. Learned the first time a recipe is added to the list. |
| List item | A product on the list, once at most: amount and unit (g, kg, ml, l, pieces, bunches or one of the household's own units, by its name), a note (brand, "Nostrami"), and, once checked, who checked it, when and in which store view. Remembers which plan entries asked for it and how much each. |
| Price | A product's price at a store on a date, in the store's currency and with VAT: the price, the package amount and unit, and its source: entered, recorded with a trip, or from a receipt. |
| Exchange rate | The rate from a currency to a household's currency, fetched daily. Only the latest is used, and the phones get it with its day. |
| Trip | One shopping trip, created by "Done shopping" or the morning cleanup: store, date, who, and the items bought, each with the store's own price at the time and what the item cost by it. That price is recorded again as the store's price. "Done shopping" in a store's view makes one trip to that store of what was checked off there or in "All"; in "All" it takes every checked item, to the store chosen in the trip's sheet or to none, and then without prices. The morning cleanup makes one trip for each store its items were checked off in. |
| Recipe | A copy of a recipe from its source URL: name, portions, cooking time, ingredients as written, nutrition, image. Refreshed from the source. |
| Recipe source | A recipe-book site whose recipes the household sees. |
| Recipe folder | A name the household groups recipes under. A recipe in a folder shows there instead of under its book or site; a refresh from the site leaves the folder alone. |
| Plan entry | A recipe, a link or free text the household intends to cook, with a state (idea, planned, ready), who added it, an optional date, a number of portions and, for a link or free text, the household's note. |
| Cooked | A plan entry that was cooked: the recipe or text, and the date. |
| Receipt | An imported PDF receipt: store, chain, date and time, total, and its lines: the text, the quantity or weight, the total paid, and the product each line was matched to, how (remembered, by name, by the language model, by a member) or that it is ignored. In review until a member confirms it. |
| Receipt match | A receipt line's text ("MBud Hackfl. Rind 500g") and the product it means, or none for a line to ignore, remembered for the next receipt. |

## Store views

```text
items in view(store) = list items whose product has this store, or has no store and is in a category the store has,
                       without those in an aisle only another store has
order in view(store) = categories in the store's order, then those it leaves out in the household's order,
                       items by name within a category
```

The "All" view shows every item, in the household's default category order.

## Prices

```text
comparable price = price, without VAT if the store's refund switch is on,
                   × the latest rate from the store's currency to the household's
unit price       = comparable price / package amount, per kg, l or piece
price here       = latest price of the product at the current store, in the store's currency
cheapest         = the store whose latest price has the lowest unit price
estimated total  = Σ items left to buy: price here (or the cheapest when there is none here) × packages
hint             = the cheapest store, when the item costs less there: its comparable price × packages,
                   in the view's currency
```

For a store with a VAT refund the total is also shown without VAT; a price estimated from another store counts there as a shelf price with the store's VAT in it. Below the store's minimum per receipt the line says how much is missing, reckoned from what is left to buy and what is checked off for the trip.

A receipt's price is the latest for its product at its store once it is saved: the prices a trip recorded after the receipt was printed are copies of older ones and are removed. A counted line records the price for one, a weighed line the price for the product's usual package if that is a weight, else for a kilogram, and several lines of one product record one price. A product weighed without a usual package by weight is marked as sold loose. A line a member counts in one of the household's own units records the price for what that unit holds: one "6er" for 9.90 is 9.90 for six pieces.

A price without VAT is `price / (1 + rate)`, with the reduced or standard rate of the store, chosen by the product's VAT rate.

Unit prices compare only within one dimension: weight, volume or count. A product with a price in grams and another in pieces shows no hint. Packages are one per item, or the item's amount divided by the package amount when both have the same unit, rounded up. An amount without a unit or in bunches counts packages: a bunch of parsley is one package of the product, which says what it holds, such as 30 g or 3 pieces.

A product sold loose has no package to round up to: 50 g of ginger at 6.25 a kilogram cost 0.31. Its pieces and bare numbers still count whole packages.

An amount in one of the household's own units counts what the unit holds: a "6er" that holds 6 pieces is six pieces. That holds where the price's package measures the same and says what is in it. A price for one piece of a product whose usual package is not one piece is the price of a pack as a receipt counts it, six bottles or one, and a "6er" is one such pack. A unit that says nothing counts packages, as a bunch does. So does one the household has renamed or deleted since the item was added, because the item keeps the name it was added with.

A recipe's cost is an estimate: each line's amount at the product's cheapest unit price in that line's dimension. A line in pieces whose product is priced only per kilogram, or the other way round, is converted with the product's weight per piece; without one it shows "price per kg" (or "per piece") and leads to the product. A line without an amount, such as salt or a spoon of oil, costs a hundredth of the product's package. A line in bunches costs so many packages. A staple without any price costs nothing and is not missing.

## Plan states

```text
idea ──plan──▶ planned ──all its list items bought──▶ ready ──cooked──▶ history
```

- Adding a planned recipe's ingredients to the list links the new list items to its plan entry.
- A list item for a plan entry has a book beside its name, with how many entries when more than one. Its sheet names each entry with how much it asked for and links to it, and shows what was added by hand on top.
- When the last linked item is bought on a trip, the entry turns ready. Adding an entry's ingredients with nothing to buy makes it ready at once, and giving an idea a day of the week plans it.
- Marking an entry ready by hand, for what was at home or bought elsewhere, takes its unchecked list items off the list, or only its share of an item another entry asked for too. Removing the entry from the plan does the same.
- An item taken off the list by hand no longer counts for its entry, and with its last item gone the entry is ready.
- Changing a planned entry's portions changes its share of the items on the list with them.
- Cooking writes the history entry and removes the plan entry, with what it still has on the list.

## Sync

```text
operation     = id, household, entity, entity id, changed fields or deletion, phone timestamp, user
apply         = per field, the later phone timestamp wins, capped at the server's time; a deletion wins over an edit, which is refused
change log    = household, sequence number, entity, entity id, deleted; one row per entity, its last change
phone shows   = the server's copy as last pulled + its queued operations applied
phone catches up by asking for all changes with a sequence number above the last one it has
```

A row two phones create offline is kept once: an item for a product already on the list, or a product, store or category with a name the household has (a store's aisle: that store has). The second ID becomes an alias of the first, operations that name it apply to the first, and phones learn that the second is deleted. A refused operation logs its entity as changed, so phones get it back as the server has it.
