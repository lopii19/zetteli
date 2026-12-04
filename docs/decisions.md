# Decisions

Decisions from the kickoff interview on 2026-11-30. When one changes, edit it here in the same change that makes it true.

## Why we build our own app

[Grocery](https://www.smartgrocery.app/) is what we use today. Its look and its store concept are what we want to keep. Sync between two phones is unreliable, its recipe import is weak, and it spends effort on things we don't use: a learned item order, inventory and best-before dates. Most of what we cook comes from our own recipe site (recipe-book), so planning meals and filling the list belong next to it.

## Open source, several households on one instance

The code will be public, so Ration works for people other than us from the start:

- An instance keeps any number of households. A household has a name, a currency, members, and its own stores, categories, products, prices, list, recipes and plan. Its members cannot see another household or tell that it exists. A user can belong to several households, such as a flat share and a family.
- The rules come from commonwealth, whose pools work the same way. Postgres keeps households apart with row-level security on `household_id`, set per connection after the app has checked membership. Every reference inside a household is a composite key with `household_id`. The app refuses to start as a superuser, because row-level security does not bind one.
- Roles: any user creates a household and becomes its admin; an instance admin can also create one for someone else and appoint admins. A name may repeat across the instance, since a taken one would tell the user that another household exists. A member hides a household from their own list; an admin archives it, which takes it out of every member's list and closes it to all but its admins, who can restore it. Neither deletes anything. A household admin adds and removes members and edits stores and categories. Every member can do everything else. There is no read-only role.
- The currency is set when a household is created. It can change while the household has no price recorded.
- Names, amounts and identities in code, tests and docs are made up. Real data lives only in the database.

## Login

Like commonwealth: with `OIDC_ISSUER` set, Ration is an OIDC client, here of the homelab Authentik. The group `ration-users` may sign in and `ration-admins` are instance admins. Without `OIDC_ISSUER`, the instance keeps its own users with passwords, a setup code in the log for the first user, and the same lockout rules as commonwealth. The login code is ported from there.

A session lasts 30 days and lives in a Postgres table. Shopping happens on the go, and an expired session in the supermarket means no sync until someone signs in again. Groups are read at sign-in, so removing someone from `ration-users` takes effect within 30 days unless a household admin removes them from the household first.

A household admin invites guests for a stay, such as a holiday. A stay has a name, a last day and one link. Whoever opens the link types a name and is a guest: a user without a login who is a member of that household. This works the same with single sign-on and with local users, because it uses neither. Opening the link creates nothing, because chat apps open a link to preview it. A guest's session lasts until the end of the stay's last day in the household's time zone. A guest who lost it, or took another device, opens the link again and types or taps their name. The link is all a guest has, so whoever has it can come in as any guest of the stay, and every guest may do the same things. A guest does what a member does, but creates no household, cannot be made an admin and is not found as a login by name. A stay takes at most 50 guests. Someone with a login who opens the link signed in joins as themselves: a member until the stay goes, who keeps their login afterwards. The link's page offers no sign-in, so that a guest does not read it as something they need. Whoever is in a household by a stay reads how many days it has left beside the household's name. Ending the stay, or the cleanup after its last day, deletes the stay with its guests and memberships: the guests are signed out, and what they entered stays, without their name. The link's token is stored as it is, so that an admin can show the link again.

## Platform: an installable web app

Ration is a progressive web app, installed to the iPhone home screen. A native iOS app would mean a second codebase and the App Store, for no feature we need. Barcode scanning is dropped.

It has to be installed to the home screen. Safari deletes the stored data of a website that hasn't been opened for seven days, but not that of a home screen app, and losing the local copy would lose changes that haven't synced yet.

## Offline and live sync

Two people check off items in the same store at the same time, and the mobile network in supermarkets is unreliable. So each phone keeps a full copy of its household's data and works without a connection:

- A service worker caches the app's files. The data lives in IndexedDB, the browser's built-in database.
- Every change is an operation with an id the phone generates. The phone applies it locally at once and queues it until the server confirms it. Sending an operation twice does no harm.
- The server applies operations in a transaction and appends each change to the household's change log with a sequence number. Server-sent events tell the other phones that something changed, and each phone pulls the changes since the last sequence number it has.
- Conflicts resolve per field: the change with the later timestamp from the phone's clock wins. Both people checking the same item can't conflict, and one checking an item while the other changes its amount keeps both changes. A deletion wins over an edit. Phone clocks are synced over the network, so ordering by them is good enough. A phone with a wrong clock would win or lose conflicts wrongly; one ahead of the server's counts as the server's time.
- The same product put on the list by two phones offline stays one item, with the later amount: adding the two amounts would need the operations to say "add" instead of "set", for a rare case.

A CRDT library such as Yjs would merge offline edits without any code of ours, but then the data would live in an opaque document instead of tables. Prices, receipts and history are relational, and SQL is where commonwealth does all its computing.

## Stores and categories

- One shopping list per household. A store view (Migros, Coop, Kaufland, Ikea) shows the products bought at that store and the products that can be bought anywhere. The "All" view shows everything.
- A product has zero or more stores. No store means any store, what the store "Allgemein" stands for in Grocery today.
- Categories correspond to aisles and areas. They are the same in every store, but each store has its own order, set by drag and drop. The "All" view uses the household's default order. Ration doesn't learn the order of items from shopping.

## The list while shopping

Checking an item off dims it in place: it stays in its category and in the total, so a mistaken tap is easy to undo. Removing something, from an item to a store, asks nothing first: the toast offers to undo it for five seconds, and until then the change stays on the phone, so taking it back never reaches the other phones. Only what the server does at once still asks first: members, recipe sites, a recipe that comes from one, and households. Checked items leave the list in two ways:

- "Done shopping" ends the trip and shows a sheet with what it was: how much was bought for what, the recipes it made ready, and what has no price yet. The trip waits on the phone until the sheet is closed, or ten minutes, and the sheet's Undo takes it back. The checked items the current view shows leave the list, their prices are recorded for the store they were checked in, and recipes whose items are all bought turn ready. Items someone else checked at another store stay until that person is done.
- Items still checked are cleared the same way the next morning at 04:00 in the household's time zone, in case nobody tapped the button.

Adding a product that is already on the list adds the amount when the units match. Adding one that is checked off means it is wanted again: it is unchecked, with the new amount. Quick add reads an amount and a unit at the start or the end ("2 Zitronen", "Milch 1 l"), finds the product in the plural too ("Gurken" is Gurke), and keeps the words after the product as the note.

## Prices

Each item shows:

- the last price at the store of the current view
- the unit price (CHF per kg, l or piece), so different package sizes compare fairly
- a hint when another store was cheaper by unit price, such as "Coop 2.95", in place of the unit price

The line below the title shows how many items are left to buy and an estimated total, where it is seen without scrolling.

A price is entered by tapping it while shopping, or comes from a receipt later. Money is stored as Postgres `numeric`, as in commonwealth. Unit prices, the hint and the total are reckoned on the phone, because the list has to show them offline: they are estimates for display, rounded to the cent, and nothing reckoned there is stored.

## Stores abroad: currency and VAT refund

We shop at Kaufland in Germany, where prices are in EUR and the VAT can be claimed back.

- A store has a currency, by default the household's. Ration records a price in the store's currency, as it stands on the shelf or the receipt, and converts it at today's exchange rate wherever it compares or adds up prices. A price from three months ago therefore follows the rate, which is what matters when deciding where to buy today. The rates come once a day from [Frankfurter](https://frankfurter.dev/), as in commonwealth, so Ration needs egress to it. Phones keep the last rate they synced and use it offline.
- A view shows one currency. A store view shows every price, its total and the cheapest-store hint in the store's currency, the hint converted ("Migros € 1.91"). The "All" view uses the household currency.
- A store abroad can have a VAT refund switch in its settings, with two rates (reduced and standard) and the minimum amount per receipt the refund needs. A product's VAT rate is reduced or standard, by default taken from its category: household and drugstore goods standard, food reduced. With the switch on, Ration compares that store's prices without VAT, while the list keeps showing the shelf price with VAT. The store view shows both totals and how much is missing to the minimum.
- Ration doesn't model Swiss import duties. Over the duty-free allowance, Swiss VAT is due on the way home, and the comparison without German VAT is too optimistic.

## Receipts

The Migros, Coop and Kaufland apps provide digital receipts as PDF. Ration imports these instead of photos, because each chain's app writes one fixed layout that a plain parser reads reliably, where OCR on a crumpled receipt is not; no language model is needed to read them. The PDF itself is not kept.

Matching a line such as "MBud Hackfl. Rind 500g" to a product goes in steps, against the products checked off on that day's trip at that store, or all products when there is none:

1. A line a member has confirmed before is remembered. Each chain writes a product the same way on every receipt, so from the second receipt on most lines match this way.
2. Names: every word of the product's name in the line, also in the plural, at the end of a compound ("Rispentomaten" is Tomaten) or abbreviated where the receipt abbreviates ("Hackfl."). When two products fit, or another product's name ends the same way, the line stays open: a wrong product is worse than none. On twelve real receipts, with product names as a household writes them, this matched 73 % of the lines, one of 64 wrongly.
3. What is left is mostly synonyms and brands ("Peterli" is Petersilie, a brand name is mineral water). If `RATION_LLM_URL` points at an OpenAI-compatible API (LiteLLM in the homelab), a language model proposes products for these lines. It gets only the open lines and the candidates' names, about a thousand tokens a receipt: with Claude Haiku 5.5 at list prices ($0.10 per million input tokens, $0.50 output) well under a cent a month for a household. Without one, members match these lines by hand.

A member confirms or changes each match, and then the prices go into the store's prices, as the receipt says them, and every confirmed line is remembered for the next receipt.

## Recipes and the meal plan

- A recipe-book source is read through its `books.json` and nginx's JSON listing of `recipes/<book>/`; each recipe from its page at `r/<book>/<recipe>`. A household adds a recipe by its URL: Ration fetches the page and reads its [schema.org Recipe](https://schema.org/Recipe) JSON-LD, which recipe-book serves at `r/<book>/<recipe>` and most recipe sites serve too, or else its schema.org microdata, the only markup Swissmilk has. A household can also add a whole recipe-book site as a source, and Ration lists all its recipes from the site's book listing.
- Ration keeps a copy of each recipe so it works offline, and refreshes the copy from the source daily.
- A household edits any recipe in place, a site's too: with the first change the copy is its own and no longer refreshed. It keeps its link, so that its recipe-book doesn't add it a second time, and it stays when the site drops it or the household removes the source. Any recipe can also go onto the list without being planned, so a set of products bought together is a recipe without portions.
- It shows the metadata the source provides: portions, cooking time and nutrition. It keeps the steps too, a step a line, so that cooking needs neither the site nor a connection; a household edits them like the ingredients.
- A plan entry is a recipe, a link without recipe data, or free text ("the curry from that video"). Its state is idea, planned (with an optional date, there is no week calendar) or ready.
- Ready means the groceries are bought. It is set automatically once all list items from that entry are bought, or when a member adds its ingredients to the list and nothing needs buying. There is no switch for the state: putting an idea on a day of the week, or its ingredients on the list, plans it.
- Cooking logs the date in the history and takes the entry out of the plan. The recipe shows when it was last cooked and how often. The history shows by date, or by recipe: what was last cooked four weeks ago or longer, and what is cooked most often. The history records the date only: no rating, no note and no cook.

Ration fetches the pages members name from the server, so it refuses addresses inside the server's network: link-local ones, such as a cloud's metadata, always; loopback and private ones unless `RATION_FETCH_PRIVATE` is set for a recipe site in the home network.

## Adding a recipe to the list

A sheet lists the recipe's ingredients with a portion selector. Staples such as salt, oil and spices start unchecked, the rest checked, and the member adjusts before adding. Ration remembers which product an ingredient name maps to, per household, so the second time needs no choice. A product already on the list gets the new amount added when the units match, and both amounts shown when they don't ("500 g + 1 Pck.").

## Languages

German, English and Portuguese, all UI text through translation keys from the start, so more languages are a translation file each. The language follows the browser until a user picks one, which is remembered per user, so it applies on every device.

## Look

Dark, after Grocery: black background, cards in dark grey, yellow accent, large title with the current store's name, categories as small uppercase headers, a round yellow add button at the bottom left. A light theme follows the system setting. The accent belongs to the household: one of four or a colour of its own is chosen when it is created, every member who joins sees it, each member can change it for themselves, and the app takes the colour of the household that is open, so two households are told apart at a glance. Light or dark is kept per device; the hand goes with the user.

## Stack

| Part | Choice | Why |
| --- | --- | --- |
| Server | Go, `net/http` with `ServeMux` patterns | As in commonwealth: one static binary, stdlib routing |
| UI | Plain JavaScript rendered in the browser from a JSON API under `/api`, a service worker, no build chain. Only the sign-in, the password change and the instance's administration are server-rendered Go templates | The app must run offline, which rules out commonwealth's server-rendered htmx. The other pages need the server anyway and are ported from commonwealth as they are |
| Local data | IndexedDB | The browser's database for structured data on the phone |
| Live updates | Server-sent events | One-way push is enough: phones send changes with ordinary requests |
| Database | Postgres via CloudNativePG, driver `pgx/v5`, row-level security on `household_id` | Homelab already runs CNPG; same isolation as commonwealth |
| Migrations | Embedded SQL files, applied at startup under an advisory lock | Replicas start concurrently |
| Login | `coreos/go-oidc` + `golang.org/x/oauth2`, or local users | Ported from commonwealth |

## Hosting

The app runs at `shopping.example.com` in the homelab Kubernetes cluster as `k8s/workloads/ration` on the in-repo `workload` chart, with a CNPG database. The gateway sends requests straight to the app, without the Authentik proxy that commonwealth has in front. The app signs people in through Authentik itself, and Authentik admits only `family` and `admins`. Without a session, the app answers only its sign-in and static files; the API answers 401, and the app shows a sign-in prompt and keeps working on its local copy.

The proxy was in front at first. Its own sign-in stopped the iPhone app on a blank page: after the password, the proxy's callback came back without the proxy's cookie and answered 400. Removing it costs a layer: a bug in the app's sign-in code is reachable from the internet. Someone disabled in Authentik keeps their app session until it ends, unless an admin removes them in Ration.

Code lives in `lopii19/ration`, private during development and public later. GitHub Actions runs the tests and pushes the image to `ghcr.io/lopii19/ration`. Recipe-book stays a static site: Ration reads it and needs no change there.

## Not in scope

Inventory, best-before dates, a learned item order, barcode scanning, migrating data from Grocery.

## Open questions

- The homelab pins egress per domain. Importing a recipe from any URL needs either open HTTPS egress for Ration or one entry per recipe site.
- The license.
