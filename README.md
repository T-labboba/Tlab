# Tlab

Shop system for T-Lab Boba, in Arabic and English, for several branches: cashier, orders, stock with recipes, purchases, expenses and reports.

It needs only [Node.js](https://nodejs.org) 22.13 or newer. There are no packages to install.

## Try it with made-up data

```bash
npm run demo
```

Open http://127.0.0.1:3000. The window shows the usernames and password. Demo data is separate and is recreated each time.

## Start for real

```bash
npm start
```

Open http://127.0.0.1:3000 and enter the setup code shown in the window to create the owner account. You can start with:

- **A copy of Easacc**: the `.html` copy file. Branches, menu, prices, costs, stock, supplier balances, delivery apps and past daily sales are read from it.
- **A copy of Easacc with the recipes sheet** (`.xlsx`): also loads recipes, kitchen preparation items and the stock of every branch. It can be loaded later from Settings.
- **An example menu**: its prices and recipes are placeholders.
- **An empty shop.**

Never add a real copy file or sheet to this repository.

| Setting | Meaning |
|---|---|
| `PORT` | Port, default `3000` |
| `HOST` | Default `127.0.0.1` (this computer only). `0.0.0.0` accepts other devices |
| `HTTPS=1` | Set when the site is behind an HTTPS web server: sign-in cookies are sent only over HTTPS and visitor addresses are read from `X-Forwarded-For` |
| `DB_FILE` | Database file, default `data/tlab.db` |
| `SETUP_CODE` | The setup code. Without it a new one is made at each start |
| `ANTHROPIC_API_KEY` | Turns on **Ask Claude**. Without it the chat stays off |

## Run it online

One server that every branch opens in a browser. `render.yaml` describes it for [Render](https://render.com): HTTPS, a disk for the data and a daily copy. It needs a paid plan, because the free one has no disk.

[Deploy to Render](https://render.com/deploy?repo=https://github.com/T-labboba/Tlab)

1. After it is deployed, open the service's **Environment** page and copy the value of `SETUP_CODE`.
2. Open the site, enter the code, and choose how to start. To move from a computer, first download a backup there (Settings, Backup) and choose **A backup of this system**.
3. Updates do not install themselves, because they restart the shop for a moment. After closing time press **Manual Deploy**.

On another host, run it behind an HTTPS web server that sets `X-Forwarded-For`, with `HTTPS=1`. Do not expose the plain HTTP port to the internet. Run one copy only: the data is one file.

**Backups:** the owner downloads one file with everything from Settings. The server also saves a copy every day in `backups/` beside the database and keeps 14. Backups hold customer and staff data, so keep them private. `data/` is never committed to git.

## Who can do what

| | Cashier | Branch manager | Owner |
|---|---|---|---|
| Open and close the day, sell, record preparation, see orders | Own branch | Own branch | All |
| Kitchen screen | Own branch | Own branch | All |
| Add and find customers, use a coupon | Yes | Yes | Yes |
| Customer list, statements and payments | – | All customers | All |
| Discounts, refunds, returns to suppliers, stock, purchases, expenses, reports | – | Own branch | All |
| Ask another branch or a warehouse for stock, send, receive | – | Own branch | All |
| Ask to buy, receive approved orders | – | Own branch | All |
| Safe balance, move money from the safe to a bank | – | Own branch | All |
| Approve purchase orders, bank accounts, starting balances, counts, money arrived, transfer stock, menu, coupons, customer credit limits, staff, branches, warehouses, settings | – | – | Yes |

## Item photos

Every item shows a picture on the cashier screen. Until it has a photo, a drawing is made from its name and category.

- One item: **Menu and photos**, **Edit**, **Add a photo**.
- Many at once: name each file after its item (`Peach Tea.jpg`), then **Add many photos**. You check the matches before saving. Items that share a name in several categories get the same photo; put the category first (`MILK Blueberry.jpg`) to choose one.

Photos are cut to a square and shrunk in the browser, kept in the database, and included in backups. Only the owner can change them.

## Reports

**Reports** has a summary, an advanced search, costs, and seven detailed reports: branches, items (by item, size, category or topping), shifts, cashiers, day by day, busy hours, and ingredient movement. Each works for any period and branch, sorts by any column, and can be printed or downloaded for Excel. Managers see only their own branch.

Sales brought from Easacc are one total per day and branch, so they appear in the branch and day reports only. Item, shift, cashier and hour reports start with the first sale made in this system.

**Advanced search** answers questions such as how much Hot Chocolate was sold. It filters by item, category, topping, payment, order type, app, cashier, status, weekday, hours, invoice total and invoice number. English item names can also be typed in Arabic letters. Item sales are after each item's share of the invoice discount.

**Costs** shows where the money goes and the cost and margin of each item at today's ingredient costs, and lists items that have no cost yet.

## Ask Claude

Owners and managers can ask about the shop's numbers in a chat. It is off until the owner adds a key:

1. Create an account at platform.claude.com, add credit, and create an API key. Use is billed there, separately from a Claude subscription, and a spending limit can be set there.
2. In Render, open the service's **Environment** page and add `ANTHROPIC_API_KEY`. Save after closing time, because the system restarts. Never put the key in the code or in a message.

The assistant only reads reports, with the same limits as the person asking, so a manager gets their own branch only. Questions, item, branch and staff names, and the figures needed for an answer are sent to Anthropic. The model used needs the account's standard 30-day data retention. Customer names and phone numbers are never sent. A chat is kept in memory for two hours and is lost at a restart. The shop can ask 200 questions a day.

## How the numbers work

- Prices include tax. The tax rate starts at 0%; set yours under Settings.
- A sale takes its recipe and toppings from stock. Stock may go below zero so a sale is never blocked; the item is then marked for counting.
- Ingredient cost is a weighted average of purchases, per branch.
- A branch sells only while its day is open. Cash expected = opening cash + cash sales − cash refunds + cash in − cash out − expenses and supplier payments made from the drawer. The cashier is asked to count before seeing that figure. More than one shift a day is fine.
- A refund takes cash from the shift that pays it back, not the one that sold it. Cash over or short counts in profit on the day of the shift.
- Every branch has a safe. What a shift hands over goes into it. Add banks, wallets or a main safe under Safes and banks.
- A balance is the sum of its movements, so cancelling an expense or correcting a count also corrects the balance. Set each starting balance to the money really there; Easacc balances are not brought in.
- Card, wallet and app sales wait under "Not in the bank yet" until the owner records that they arrived. The fee taken off is a cost for the whole shop, so it shows only when no branch is chosen.
- Deposits, withdrawals, transfers and starting balances are not in profit. Differences in later counts are.
- A kitchen batch can make an ingredient (Milk base): its ingredients leave the stock and what came out enters it at their cost, so it counts in profit when a drink that uses it is sold. Set what a batch makes in the item's sizes under Items and prices. The recipes sheet does not say how much a batch gives, so enter that yourself.
- The kitchen screen shows paid orders until they are marked ready, and checks for new ones every 4 seconds. The time turns yellow after 5 minutes and red after 10. An order nobody marked leaves the screen after 12 hours. A refunded order stays, crossed out, until the kitchen confirms.
- A warehouse is a branch that holds stock and does not sell. Mark it under Settings, Branches.
- Branch requests: goods leave the sender when sent and enter the other branch when it counts them, at the sender's average cost. In between they still count in the shop's value. What did not arrive goes back to the sender or is recorded as the sender's waste.
- Purchase orders: a manager asks, the owner chooses the supplier and approves, and each delivery is received as a purchase. What did not arrive stays on the order. Suggested quantities are 7 days of use plus the low-stock level, less stock on hand and on the way.
- Kitchen batches that make nothing kept in stock (a boba pot, brewed tea) take their ingredients when they are recorded under Preparation, not when drinks are sold. Their cost counts on that day.
- Loading the recipes sheet again replaces recipes, but loads stock only for branches with no stock changes yet.
- The owner can correct a wrong average price under Stock. That changes what the stock is worth, not the profit.
- Net profit = sales after tax − ingredients used − preparation − delivery app commission − waste and count differences − expenses − card and bank fees ± cash over or short. Buying stock is not itself an expense, so do not also enter it under Expenses.
- An item without a recipe uses its fixed cost and takes nothing from stock. Sales with neither are listed in the report, because profit then looks too high.
- Sales brought from Easacc count in sales, invoices, days and branches. They came without costs, so they are not in profit.
- Stock with a negative average price in Easacc is brought in at zero cost by the copy, or at the usual price of the other branches by the sheet, and is listed for review.
- App commission is worked out on the invoice total without the delivery fee.
- A refund can take back some of the drinks. The customer gets what they paid for them after the discount, and the app commission goes down with the invoice.
- Sending goods back to a supplier lowers that purchase and the stock. If more was paid than the new total, the difference returns to the safe, bank or drawer you choose.
- Customers are shared by all branches, one record per phone number. The cashier finds them by part of the name or phone and never sees the whole list.
- A sale on account needs a customer with a credit limit set by the owner. It counts as a sale that day; the money enters a safe, bank or drawer when the payment is recorded.
- One coupon per order. "Buy one, get one" pairs drinks from the dearest down and gives the cheaper of each pair free; toppings are always paid. A fully refunded order gives its coupon use back.
- A refund removes the sale from the day it was sold. If the drinks were already made, their ingredients stay as a cost.
- The sugar and ice choices are saved with the order but do not change the recipe quantities.

## Tests

```bash
npm test
```
