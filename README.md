# StallCall

[![CI](https://github.com/kcd20/StallCall/actions/workflows/ci.yml/badge.svg)](https://github.com/kcd20/StallCall/actions/workflows/ci.yml)

Order ahead from Singapore hawker stalls and skip the queue. Customers order from several stalls
in one go and pay once; each stall sees its own orders on a tablet and calls the customer when
the food is ready.

**Live demo:** [customer app](https://stallcall.kok-chengda.workers.dev) ·
[stall dashboard](https://stallcall-stalls.kok-chengda.workers.dev/choose)

> Payments are **mocked**: a test screen lets you choose "Pay" or "Decline", and no real money
> moves. The services run on free hosting and sleep when idle, so the first visit can take up to
> a minute ("Waking up the kitchen…").

**Try it:** open the stall dashboard and pick _Ah Kow Hainanese Chicken Rice_. In the customer
app, order a dish from that stall and pay. The order appears on the dashboard within a second;
move it along with **Start → Mark ready**, and the customer's tracker updates live.

![One order from menu to pickup: the customer's phone on the left, the stall's tablet on the right](docs/images/demo.gif)

## Screenshots

**Customer app** (phone): choose a stall, pick dishes, pay, then follow the order until it's
ready to collect.

![Customer app: the list of stalls, a stall's menu, the payment screen, and the order tracker showing Ready](docs/images/customer.png)

**Stall dashboard** (tablet): new, preparing and ready orders, updated live.

![Stall dashboard: orders in New, Preparing and Ready columns](docs/images/stall-board.png)

The **Menu** tab sets what customers see: the stall's picks, the order of the dishes, the stall
photo, and what's sold out. **Settings** opens or closes the stall, pauses new orders for 15 or
30 minutes, and sets the prep time behind the wait customers see.

![Stall dashboard's Menu tab: featured dishes, reorder arrows, stall photo and availability switches](docs/images/stall-menu.png)

## Highlights

- **Four services, each owning its data.** One Postgres database, one schema per service, no
  cross-schema foreign keys; services talk over REST and RabbitMQ events.
- **Payments and refunds that can't get lost.** A payment's result, or a refund request, is
  written in the same transaction as its event (transactional outbox) and relayed to RabbitMQ;
  consumers are idempotent. A stall cancelling a paid order refunds it, once, automatically.
- **Live updates** from RabbitMQ to the browser over Server-Sent Events, with polling as a
  safety net.
- **Unpaid checkouts expire** without racing payments: both paths lock the checkout row.
- **Tested at every level**, about 640 tests: unit and component tests, store tests against real
  Postgres, consumer and publisher tests against real RabbitMQ, and an end-to-end payment and
  refund check in CI.
- **Deployed for free** with CI-gated deploys: GitHub Actions, Render, Neon, CloudAMQP and
  Cloudflare.

## Contents

- [Use cases](#use-cases)
- [Architecture](#architecture)
- [Domain model](#domain-model)
- [Order lifecycle](#order-lifecycle)
- [Key flows](#key-flows)
- [Design decisions and trade-offs](#design-decisions-and-trade-offs)
- [Testing](#testing)
- [CI/CD and deployment](#cicd-and-deployment)
- [Running it locally](#running-it-locally)
- [Project layout](#project-layout)
- [Known limitations and next steps](#known-limitations-and-next-steps)

## Use cases

Three kinds of people use StallCall, and two outside parties act on it. Customers use the phone
app and stalls use the tablet dashboard; the admin has no screen, only an API that needs the
admin key.

```mermaid
flowchart LR
  CUSTOMER["Customer<br/>phone"]
  STALL["Stall owner<br/>tablet"]
  ADMIN["Admin<br/>API with the admin key"]

  subgraph SC["StallCall"]
    direction TB
    UC1(["Browse stalls, menus<br/>and wait times"])
    UC2(["Order from several stalls<br/>in one checkout"])
    UC3(["Pay for a checkout"])
    UC4(["Track orders live"])
    UC5(["Run the live order board:<br/>start, ready, collected"])
    UC6(["Cancel a new order"])
    UC7(["Refund a paid order"])
    UC8(["Manage the menu:<br/>sold out, featured,<br/>order, stall photo"])
    UC9(["Open or close,<br/>pause orders,<br/>set prep time"])
    UC10(["Change prices, add dishes"])
    UC11(["Expire unpaid checkouts"])
  end

  PROVIDER["Payment provider<br/>mock now, Stripe later"]
  CLOCK["Clock"]

  CUSTOMER --- UC1 & UC2 & UC3 & UC4
  STALL --- UC5 & UC6 & UC8 & UC9
  ADMIN --- UC10
  UC3 --- PROVIDER
  UC7 --- PROVIDER
  UC11 --- CLOCK
  UC6 -. "«include» when it was paid" .-> UC7

  classDef actor fill:none,stroke-dasharray:4 3
  class CUSTOMER,STALL,ADMIN,PROVIDER,CLOCK actor
```

- **Paying** is the one use case that spans every service: the checkout is priced from the menu,
  paid through the provider, and the paid orders reach each stall's board live
  ([flow 1](#1-ordering-and-paying)).
- **Cancelling** a paid order always refunds it, once, automatically
  ([flow 4](#4-a-stall-cancels-a-paid-order)). Nobody refunds by hand.
- **Expiring** is done by the clock, not a person: a checkout left unpaid past its deadline has
  its orders cancelled ([flow 3](#3-a-checkout-nobody-pays-for)).

## Architecture

```mermaid
flowchart TB
  subgraph Apps["Browser apps"]
    CW["customer-web<br/>React, phone-first"]
    SD["stall-dashboard<br/>React, tablet"]
  end

  subgraph Services["Services, talking over REST and RabbitMQ events"]
    MENU["menu-service<br/>stalls, dishes"]
    PAY["payment-service<br/>payments, refunds, outbox"]
    ORDER["order-service<br/>checkouts, orders, outbox"]
    NOTIFY["notification-service<br/>live updates"]
    MQ{{"RabbitMQ<br/>stallcall.events"}}
  end

  subgraph Postgres["Postgres, one schema per service"]
    MS[("menu")]
    PS[("payments")]
    OS[("orders")]
  end

  Apps -- "REST" --> MENU & PAY & ORDER
  NOTIFY -. "Server-Sent Events" .-> Apps
  PAY -- "REST: checkout total" --> ORDER
  ORDER -- "REST: dish prices" --> MENU
  PAY -- "PaymentSucceeded, PaymentFailed, RefundSucceeded" --> MQ
  ORDER -- "OrderStatusChanged, RefundRequested" --> MQ
  MQ -- "PaymentSucceeded, RefundSucceeded" --> ORDER
  MQ -- "RefundRequested" --> PAY
  MQ -- "OrderStatusChanged" --> NOTIFY
  MENU --> MS
  PAY --> PS
  ORDER --> OS
```

| Component              | Responsibility                                                  | Owns                                     |
| ---------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| `apps/customer-web`    | Browse stalls, multi-stall cart, pay, track orders live         | cart and recent orders in `localStorage` |
| `apps/stall-dashboard` | A stall's live board; its menu (picks, order, photo, sold out); open/closed, pause and prep time | the chosen stall in `localStorage`       |
| `menu-service`         | Stalls, dishes, open or closed, picks, menu order, dish photos  | schema `menu`                            |
| `order-service`        | Checkouts priced from the menu, orders, the status state machine | schema `orders`                          |
| `payment-service`      | Payments and refunds behind a `PaymentProvider` interface       | schema `payments`                        |
| `notification-service` | Turns `OrderStatusChanged` into Server-Sent Events for browsers | nothing (stateless)                      |
| `packages/shared`      | The contract (Zod schemas for every event and REST body), the outbox relay |                                          |
| `packages/ui`          | Shared React components and design tokens                       |                                          |

- **Synchronous REST** where the caller needs an answer now: reading a menu, placing a checkout,
  order-service pricing each dish from menu-service, and payment-service asking order-service for
  a checkout's total.
- **Asynchronous events** for everything that reacts to a change: a payment moving orders to the
  kitchen, a cancelled paid order being refunded, and status changes reaching open screens. Event payloads are Zod schemas in
  `@stallcall/shared`, validated when published and when consumed.
- **One definition of each REST body.** Stalls, orders, checkouts and payments are Zod schemas in
  `@stallcall/shared`. The services validate requests and responses with them and generate their
  OpenAPI docs from them; the React apps import the inferred types, so a renamed field fails the
  build on both sides instead of showing up as a blank on screen.

## Domain model

### Bounded contexts

Each service is one bounded context with its own words for things: to Menu a dish has a price
that can change; to Ordering an order item has the price it was bought at. The arrows point from
upstream (whoever defines the contract) to downstream (whoever uses it).

```mermaid
flowchart LR
  subgraph CORE["Core domain"]
    ORDER["Ordering<br/>order-service<br/>checkout, order,<br/>order number, status,<br/>queue, refund owed"]
  end
  subgraph SUPPORTING["Supporting"]
    MENU["Menu<br/>menu-service<br/>stall, dish, price, sold out,<br/>open, paused, prep time"]
  end
  subgraph GENERIC["Generic: could be bought in"]
    PAY["Payment<br/>payment-service<br/>payment, refund, provider"]
    LIVE["Live updates<br/>notification-service<br/>stream, topic,<br/>order change"]
  end
  PROVIDER["Payment provider<br/>mock now, Stripe later"]

  MENU -- "REST, open host service:<br/>dishes and prices at checkout" --> ORDER
  ORDER -- "REST: a checkout's total" --> PAY
  PAY -- "events: PaymentSucceeded,<br/>RefundSucceeded" --> ORDER
  ORDER -- "event: RefundRequested" --> PAY
  ORDER -- "event: OrderStatusChanged<br/>(conformist)" --> LIVE
  PAY -- "anticorruption layer:<br/>the PaymentProvider interface" --- PROVIDER
```

- **Ordering is the core domain:** the multi-stall checkout and the kitchen workflow are what
  StallCall is for. Menu supports it; payments and live updates are generic problems that could be
  handed to a product (Stripe, a push service) without changing the core.
- **Published language.** Every REST body and event is a Zod schema in `@stallcall/shared`. It
  holds only these contracts, never domain logic, so the contexts share words, not code.
- **Ordering copies from the menu instead of pointing at it.** It asks menu-service for each dish
  and copies the name and price into the order item, so a later price change never alters an
  order.
- **Ordering and Payment are partners, each upstream for part of the flow.** Payment asks
  Ordering what a checkout costs; Ordering learns from Payment's events that it was paid or
  refunded. Neither reads the other's database.
- **The payment provider sits behind an anticorruption layer.** `PaymentProvider` speaks
  StallCall's terms (create, refund, webhook), so swapping the mock for Stripe touches only one
  class ([payment-service internals](#payment-service-internals)).

### Entities

Each service owns its own entities. References across services are ids only (dashed lines),
never foreign keys, and an order item copies the dish's name and price when ordered, so later
menu changes never alter an existing order.

```mermaid
classDiagram
  direction LR

  namespace menu_service {
    class Stall {
      +UUID id
      +String name
      +String stallNumber
      +String hawkerCentre
      +String cuisine
      +Boolean isOpen
      +Int avgPrepMinutes
      +DateTime pausedUntil
      +UUID photoDishId
    }
    class Dish {
      +UUID id
      +String name
      +String description
      +Int priceCents
      +Boolean isAvailable
      +Boolean isFeatured
      +Int position
      +String imageUrl
    }
  }

  namespace order_service {
    class Checkout {
      +UUID id
      +Int totalCents
      +DateTime expiresAt
      +DateTime expiredAt
    }
    class Order {
      +UUID id
      +String orderNumber
      +UUID stallId
      +String customerName
      +OrderStatus status
      +Int totalCents
      +RefundStatus refundStatus
    }
    class OrderItem {
      +UUID dishId
      +String dishName
      +Int unitPriceCents
      +Int quantity
      +String notes
    }
    class OrderStatus {
      <<enumeration>>
      PENDING_PAYMENT
      RECEIVED
      PREPARING
      READY
      COLLECTED
      CANCELLED
    }
  }

  namespace payment_service {
    class Payment {
      +UUID id
      +UUID checkoutId
      +Int amountCents
      +PaymentStatus status
      +String failureReason
      +DateTime expiresAt
    }
    class PaymentStatus {
      <<enumeration>>
      PENDING
      SUCCEEDED
      FAILED
    }
    class Refund {
      +UUID id
      +String orderId
      +Int amountCents
      +RefundStatus status
      +String reason
    }
    class OutboxEvent {
      +UUID id
      +String type
      +Json payload
      +DateTime publishedAt
      +Int attempts
      +String lastError
    }
  }

  Stall "1" *-- "many" Dish
  Checkout "1" *-- "1..10" Order : one per stall
  Order "1" *-- "1..20" OrderItem
  Order --> OrderStatus
  Payment --> PaymentStatus
  Payment ..> Checkout : checkoutId
  Order ..> Stall : stallId
  OrderItem ..> Dish : dishId
  Payment ..> OutboxEvent : result saved with its event
  Payment "1" *-- "0..*" Refund : one per cancelled order
  Refund ..> Order : orderId
```

- **A checkout** is one customer paying once for orders at several stalls. Each stall gets its
  own `Order`, so a stall's board only ever shows its own dishes.
- **Money** is integer cents in SGD throughout. The browser sends only dish ids and quantities:
  order-service looks up each dish's name, price and availability in menu-service, refuses a
  closed stall or an unavailable dish (`409`), and works out the totals.
- **A checkout has at most one pending or succeeded payment**, enforced by a partial unique
  index. A declined payment is `FAILED`, and paying again creates a new one.
- **Refunds are per order**, because a payment covers several stalls: a cancelled order gets its
  own total back, at most once (`orderId` is unique), and a payment's refunds never add up to more
  than was paid. Both services have an outbox, each in its own schema.

### payment-service internals

The provider is behind an interface, so a real gateway can replace the mock without touching the
routes, the outbox or the events.

```mermaid
classDiagram
  direction LR

  class PaymentProvider {
    <<interface>>
    +name: mock or stripe
    +createPayment(checkoutId, amountCents, currency)
    +refund(providerPaymentId, amountCents, idempotencyKey)
    +handleWebhook(rawBody, headers)
  }
  class Routes {
    +POST payments
    +GET payments by id
    +POST mock-result, mock only
  }
  class MockPaymentProvider
  class StripePaymentProvider {
    not implemented yet
  }
  class PaymentStore {
    <<interface>>
    +findActive(checkoutId)
    +create(payment)
    +complete(id, result)
  }
  class OrderClient {
    <<interface>>
    +getCheckout(id)
  }
  class RefundConsumer {
    queue payment-service.refunds
    +handle(RefundRequested)
  }
  class RefundStore {
    <<interface>>
    +start(orderId, checkoutId, amountCents)
    +complete(id, providerRefundId)
  }
  class OutboxRelay {
    +start()
    +nudge()
    +stop()
  }
  class OutboxCleanup {
    +start()
    +stop()
  }
  class EventPublisher {
    <<interface>>
    +publish(event)
  }
  class OutboxTable {
    <<interface>>
    +pending(limit)
    +markSent(id)
    +deleteSentBefore(cutoff)
  }

  PaymentProvider <|.. MockPaymentProvider
  PaymentProvider <|.. StripePaymentProvider
  Routes --> PaymentProvider
  Routes --> PaymentStore
  Routes --> OrderClient : checkout total
  Routes --> OutboxRelay : nudge after a payment finishes
  OutboxRelay --> EventPublisher : RabbitMQ, with confirms
  OutboxRelay --> OutboxTable : reads unsent events
  OutboxCleanup --> OutboxTable : deletes old sent events
  RefundConsumer --> RefundStore
  RefundConsumer --> PaymentProvider : refund
  RefundConsumer --> OutboxRelay : nudge after a refund
```

`OutboxRelay` and `OutboxCleanup` live in `@stallcall/shared/outbox` and know nothing about
payments: a service hands them its own `OutboxTable` and the Zod schema its events must fit.
order-service runs the same two over its own outbox, for refund requests.

Every dependency is passed in (`buildApp({ store, orders, provider, outbox })`), so tests use
in-memory fakes for the routes and the real Prisma store against Postgres for the store.

## Order lifecycle

order-service owns order status. Every change goes through one state machine
(`order-status.ts`) and a compare-and-set update, so two tablets can't both move the same order.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> PENDING_PAYMENT : checkout placed
  PENDING_PAYMENT --> RECEIVED : PaymentSucceeded event (payment only)
  PENDING_PAYMENT --> CANCELLED : not paid in time (expiry job)
  RECEIVED --> PREPARING : stall taps Start
  RECEIVED --> CANCELLED : stall cancels (refunded)
  PREPARING --> READY : Mark ready
  READY --> COLLECTED : Collected
  COLLECTED --> [*]
  CANCELLED --> [*]
```

- **Only a payment can send an order to the kitchen.** The REST API refuses
  `PENDING_PAYMENT → RECEIVED`, and the stall dashboard doesn't show unpaid orders at all.
- **Cancelling a paid order refunds it.** The refund request is saved with the cancellation (see
  flow 4); the order shows `refund: PENDING`, then `REFUNDED`.
- **A refused move is a `409 Conflict`** with a readable reason, such as
  "Cannot move an order from RECEIVED to READY; allowed next: PREPARING, CANCELLED".

## Key flows

### 1. Ordering and paying

The customer places one checkout, then pays. The payment's result reaches the stalls through the
outbox and RabbitMQ, and the open screens hear about it over Server-Sent Events.

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant CW as customer-web
  participant O as order-service
  participant P as payment-service
  participant DB as payments DB
  participant MQ as RabbitMQ
  participant N as notification-service
  participant SD as stall-dashboard

  C->>CW: Continue to payment
  CW->>O: POST /checkouts (dishes per stall)
  O-->>CW: 201 checkout, one PENDING_PAYMENT order per stall, expiresAt
  CW->>P: POST /payments { checkoutId }
  P->>O: GET /checkouts/:id
  O-->>P: total, order statuses, expiresAt
  P-->>CW: 201 payment PENDING (amount from order-service)
  C->>CW: Pay
  CW->>P: POST /payments/:id/mock-result { outcome: pay }
  rect rgba(120, 160, 220, 0.15)
    Note over P,DB: one transaction
    P->>DB: payment SUCCEEDED
    P->>DB: insert outbox event PaymentSucceeded
  end
  P-->>CW: 200 SUCCEEDED
  P->>MQ: outbox relay publishes, waits for the broker's confirm
  P->>DB: mark the event sent
  MQ->>O: PaymentSucceeded (durable queue order-service.payments)
  O->>O: lock checkout, move its PENDING_PAYMENT orders to RECEIVED
  O->>MQ: OrderStatusChanged for each order
  MQ->>N: OrderStatusChanged
  N-->>CW: SSE "order-changed" on /streams/checkouts/:id
  N-->>SD: SSE "order-changed" on /streams/stalls/:id
  CW->>O: refetch checkout (now RECEIVED)
  SD->>O: refetch the stall's orders (new order in New)
```

- **If RabbitMQ is down,** step 13 fails and the event waits in the outbox. The relay retries
  every second, oldest first, and the customer still gets their answer at step 12.
- **If order-service is down,** the event waits in its durable queue until it's back.
- **Delivery is at least once.** order-service's update only touches orders still
  `PENDING_PAYMENT`, so a duplicate event changes nothing and announces nothing.

### 2. A stall moves an order along

```mermaid
sequenceDiagram
  actor S as Stall owner
  participant SD as stall-dashboard
  participant O as order-service
  participant MQ as RabbitMQ
  participant N as notification-service
  participant CW as customer-web

  S->>SD: Mark ready
  SD->>O: PATCH /orders/:id/status { status: READY }
  O->>O: state machine check, then UPDATE ... WHERE status = PREPARING
  alt someone else changed it first
    O-->>SD: 409 Conflict
    SD->>O: refetch, show a notice
  else updated
    O-->>SD: 200 order READY
    O-)MQ: OrderStatusChanged (best effort)
    MQ->>N: OrderStatusChanged
    N-->>CW: SSE "order-changed"
    CW->>O: refetch, then shows Ready, collect at the stall
  end
```

Status announcements are best effort: if one is lost, the apps' polling (every 30 seconds while
the stream is connected, 5 while it's down) still picks the change up. Payments use the outbox
because a lost payment event would mean a paid order never reaching the stall.

### 3. A checkout nobody pays for

```mermaid
sequenceDiagram
  participant CW as customer-web
  participant P as payment-service
  participant O as order-service
  participant Job as expiry job (order-service)
  participant MQ as RabbitMQ

  Note over CW,O: checkout placed at 12:00, expiresAt 12:15
  CW->>P: POST /payments at 12:16
  P-->>CW: 409 This checkout has expired
  CW->>CW: "Too late to pay", Order again
  Note over Job: every 15 s, cutoff = now - 5 min grace
  Job->>O: lock overdue checkouts (FOR UPDATE SKIP LOCKED)
  Job->>O: cancel their PENDING_PAYMENT orders, set expiredAt
  Job->>MQ: OrderStatusChanged (CANCELLED) for each
```

- **The 5-minute grace period** gives a payment finished just before the deadline time for its
  event to arrive, for example while RabbitMQ is briefly down.
- **Paying and expiring both lock the checkout row,** so a checkout ends up either wholly paid or
  wholly expired. A payment that still arrives after expiry is refunded, as in flow 4.

### 4. A stall cancels a paid order

The refund crosses both services. Each step saves its event in the same transaction as its own
change, so the money can't be lost between them, and each consumer can safely see a message twice.

```mermaid
sequenceDiagram
  autonumber
  participant SD as stall-dashboard
  participant O as order-service
  participant MQ as RabbitMQ
  participant P as payment-service
  participant Prov as PaymentProvider

  SD->>O: PATCH /orders/{id}/status CANCELLED
  O->>O: one transaction: CANCELLED, refund PENDING, RefundRequested into the outbox
  O-->>SD: 200, refund PENDING
  O->>MQ: outbox relay publishes RefundRequested
  MQ->>P: payment-service.refunds queue
  P->>P: lock the payment, check the total, record the refund (once per order)
  P->>Prov: refund(amount, idempotencyKey = refund id)
  Prov-->>P: refunded
  P->>P: one transaction: SUCCEEDED, RefundSucceeded into the outbox
  P->>MQ: outbox relay publishes RefundSucceeded
  MQ->>O: order-service.payments queue
  O->>O: refund REFUNDED
  Note over SD,O: the customer's tracker polls while a refund is on its way
```

- **Never twice:** the refund is recorded once per order, the provider gets the same idempotency
  key on every retry, and only the first completion counts.
- **Never more than was paid:** refunds for one payment take turns on the payment's row lock
  before checking the running total.
- **Failures retry:** if the provider or a database is down, the message goes back on the queue
  and is tried again.

## Design decisions and trade-offs

| Decision | Why | Trade-off |
| --- | --- | --- |
| **One database, one schema per service** | Each service owns its data and migrations; one Postgres keeps hosting simple and free. | No cross-service joins or foreign keys: data is copied (dish name and price) or fetched by API. |
| **REST for questions, events for reactions** | Callers that need an answer get one now; services that react to a change aren't coupled to the one making it. | Eventual consistency, so the UI must cope with "paid, orders on their way". |
| **Transactional outbox for money events** | A payment's result, a refund request and a refund are each saved with their event, so neither can exist without the other, and RabbitMQ being down only delays delivery. One shared relay serves both services. | A relay to run and an outbox to clean up in each service (sent rows are deleted after 7 days). At-least-once delivery, so consumers must be idempotent. |
| **Best-effort events for order status** | A missed status nudge is harmless because the apps also poll. | Not every change is guaranteed to arrive live. |
| **Server-Sent Events carrying a nudge, not data** | One-way, plain HTTP, reconnects by itself; the app refetches from order-service, which stays the single source of truth. | An extra request per change. |
| **Payments behind a provider interface, mocked** | Runs locally and in CI with no accounts or secrets; Stripe can be added behind the same interface. | The mock can't show real-world failures such as webhook retries. |
| **The amount comes from order-service, never the browser** | A customer can't change what they're charged. | payment-service depends on order-service being up to start a payment. |
| **Unpaid checkouts expire with a grace period** | Abandoned orders clear themselves, without cancelling a payment that's still in flight. | Firm deadline: a slow customer has to order again. |
| **Free-tier hosting with sleeping services** | A public demo at no cost. | Up to a minute's wait on the first visit; the apps wake all services at once and say so. |

Smaller choices worth a look:

- **Idempotent consumers:** order-service moves orders with one
  `UPDATE … WHERE status = 'PENDING_PAYMENT' … RETURNING`, so a duplicate event moves nothing.
- **Compare-and-set status changes:** `UPDATE … WHERE id = ? AND status = <the status read>`,
  and a lost race is a `409`, not a silent overwrite.
- **A board is a view, not a clean-up:** a stall's board lists only orders placed in the last 3
  hours (`BOARD_WINDOW_HOURS`). Older unfinished orders, long since collected or abandoned, drop
  off it; nothing is deleted, and customers' links keep working.
- **One wait formula, everywhere:** a stall's wait is its prep time plus a minute per order in its
  queue (`@stallcall/shared/wait`, no dependencies, so the browser apps can import it). The
  customer's menu and tracker and the stall's Settings tab can't disagree.
- **Dependency injection without a framework:** each service's `buildApp(deps)` takes its store,
  clients and publisher, which makes the routes trivially testable.
- **Contract checks at both ends:** events are validated against the shared Zod schemas when
  published and when consumed; a message that doesn't fit is dropped and logged rather than
  retried forever.

## Testing

```text
                         ┌──────────────────┐
                         │  End-to-end (CI) │  real services, Postgres and RabbitMQ:
                         │                  │  decline, retry, pay, expiry, safety rules
                    ┌────┴──────────────────┴────┐
                    │  Postgres and RabbitMQ     │  Prisma stores against real Postgres;
                    │  integration tests         │  publishers and consumers against real RabbitMQ
               ┌────┴────────────────────────────┴────┐
               │  Unit and component tests            │  routes with in-memory fakes, state machine,
               │                                      │  React screens with Testing Library
               └──────────────────────────────────────┘
```

- **About 640 tests**, run with Vitest; `npm test` runs them all.
- **Database tests** (`*.db.test.ts`) run each service's real Prisma store against a throwaway
  `*_test` database. That covers SQL, transactions, the partial unique index, row locks and
  races (for example, paying and expiring the same checkout at the same moment, 50 times).
- **RabbitMQ tests** (`*.rabbit.test.ts`) publish and consume real messages, including events
  that wait in a durable queue while the consumer is down.
- **End to end** ([`scripts/e2e-payment.mjs`](scripts/e2e-payment.mjs)): CI starts the real
  services with a 15-second payment deadline and plays a customer: decline, retry, pay, check
  that the orders reached the stalls and the live stream, have one stall cancel and wait for the
  refund, and watch an abandoned checkout expire.
- **Load and stress tests** ([`scripts/load`](scripts/load)) with k6: simulated customers browse,
  order from one or two stalls, pay, and wait for their orders to reach the stalls, while stall
  tablets refresh their boards. The load test (20 customers at once for 3 minutes) runs in CI on
  every push and fails if 95% of answers take over 500 ms, more than 1% of requests fail, or any
  paid order doesn't reach its stall. The stress test climbs to 1,000 customers to find the limit,
  then drops back to check it recovers; it runs from the Actions tab's "Run workflow" button.
- **The tests were checked against deliberate bugs.** For each behaviour, the code was broken on
  purpose (for example, skipping the row lock, or not waiting for the grace period) to confirm a
  test fails.

## CI/CD and deployment

```mermaid
flowchart LR
  PUSH["git push"] --> GHA

  subgraph GHA["GitHub Actions"]
    direction TB
    BT["build-test<br/>format, lint, build,<br/>typecheck, tests + coverage"]
    E2E["e2e<br/>real services + Postgres + RabbitMQ"]
    SAST["sast<br/>CodeQL static analysis"]
    DAST["dast<br/>OWASP ZAP scan of<br/>the running APIs"]
    PERF["performance<br/>k6 load test"]
    DK["docker<br/>build each service image"]
    DEP["deploy<br/>changed services only,<br/>exact commit that passed"]
    BT & E2E & SAST & DAST & PERF & DK --> DEP
  end

  DEP -- deploy hooks --> RENDER
  PUSH -- "builds on every push" --> CF

  subgraph RENDER["Render, Singapore"]
    S1["menu"] & S2["order"] & S3["payment"] & S4["notification"]
  end
  subgraph CF["Cloudflare Workers"]
    A1["customer app"] & A2["stall dashboard"]
  end

  RENDER --- NEON[("Neon Postgres")]
  RENDER --- AMQP{{"CloudAMQP RabbitMQ"}}
```

- **Every push** runs formatting, lint, build, typecheck, all tests with coverage, the
  end-to-end check, two security scans, a load test, and a Docker build of each service.
- **Security scans.** CodeQL (SAST) reads the TypeScript and the workflow files for security
  bugs; its findings appear under the repo's Security tab. OWASP ZAP (DAST) starts the real
  services, reads each one's OpenAPI description, and attacks every endpoint; its HTML reports
  are attached to the run. Its first scan found no high or medium risks, only missing security
  headers, which every service now sends through `@fastify/helmet`
  ([`security-headers`](packages/shared/src/security-headers/index.ts)).
- **The apps send security headers too.** Their build writes Cloudflare's `_headers` file
  ([`vite-security-headers`](packages/ui/src/vite-security-headers.ts)): a Content-Security-Policy
  that allows only the app's own scripts and styles and calls to its own services (built from the
  same `VITE_*_API_URL` settings), and `frame-ancestors 'none'`, so no other site can show the
  stall dashboard in a hidden frame and trick a stall into cancelling (and refunding) an order.
- **Deploys happen only after all of that passes on `main`.** The last CI job calls Render's
  deploy hook for each service the push changed, pinned to the exact commit that passed
  ([`scripts/deploy-render.sh`](scripts/deploy-render.sh)). Render's own auto-deploy is off
  ([`render.yaml`](render.yaml)).
- **Each service creates its tables when it starts** (`prisma migrate deploy`), because free
  hosting has no separate pre-deploy step.
- **Secrets** (database and RabbitMQ addresses, deploy hooks) live only in Render's dashboard
  and GitHub Actions secrets, never in the repo.
- **Free-tier details:** services sleep after 15 minutes. The apps call every service's `/wake`
  at once when they open. It's the same check as `/health`, which ad blockers' EasyPrivacy list
  blocks for every `onrender.com` address.

### Where it runs

Every arrow is HTTPS unless its box says otherwise. Deploys reach Render as shown above.

```mermaid
flowchart LR
  BROWSERS["Browsers<br/>customer's phone,<br/>stall's tablet"]

  subgraph CF["Cloudflare Workers · global edge"]
    CWA["customer app<br/>static files + _headers"]
    SDA["stall dashboard<br/>static files + _headers"]
  end

  subgraph RENDER["Render · Singapore · free Docker web services"]
    MENU["menu-service"]
    ORDER["order-service"]
    PAY["payment-service"]
    NOTIFY["notification-service"]
  end

  NEON[("Neon Postgres<br/>Singapore · TLS<br/>schemas: menu,<br/>orders, payments")]
  AMQP{{"CloudAMQP<br/>RabbitMQ · AMQPS"}}

  BROWSERS -- "load the apps" --> CWA & SDA
  BROWSERS -- "REST" --> MENU & ORDER & PAY
  BROWSERS -- "live updates (SSE)" --> NOTIFY
  ORDER -- "prices" --> MENU
  PAY -- "checkout total" --> ORDER
  MENU & ORDER & PAY --> NEON
  ORDER & PAY & NOTIFY --> AMQP
```

| Node                       | Runs                                 | Talks to                                   |
| -------------------------- | ------------------------------------ | ------------------------------------------ |
| Cloudflare Workers         | The two apps as static files         | Nothing: browsers call the services        |
| Render, one per service    | A Docker image built from the repo   | Neon, CloudAMQP, and each other over HTTPS |
| Neon                       | One Postgres database, a schema each | Only menu-, order- and payment-service     |
| CloudAMQP                  | The `stallcall.events` exchange      | order-, payment- and notification-service  |

- **Everything the browser loads is HTTPS**, and the services are reached on their public
  `onrender.com` addresses: free hosting has no private network, so service-to-service calls are
  HTTPS too.
- **Two gates in the browser:** the services' CORS allowlist decides which sites may call them,
  and the apps' Content-Security-Policy decides which services the apps may call.
- **One region** (Singapore) for the services and the database, close to the hawker centres.

## Running it locally

Prerequisites: Node 22+, npm and Docker.

```sh
npm install
cp .env.example .env
docker compose up -d                       # Postgres :5432, RabbitMQ :5672 (UI on :15672)

npm run db:migrate -w @stallcall/menu-service
npm run db:migrate -w @stallcall/order-service
npm run db:migrate -w @stallcall/payment-service
npm run db:seed -w @stallcall/menu-service  # 4 stalls, 16 dishes

npm run dev                                 # every service and both apps
```

- Customer app: <http://localhost:5173>
- Stall dashboard: <http://localhost:5174>
- API docs (Swagger): <http://localhost:4001/docs> (menu), <http://localhost:4002/docs>
  (orders), <http://localhost:4003/docs> (payments)

Tests: `npm test`. The Postgres and RabbitMQ tests use `TEST_DATABASE_URL` and
`TEST_RABBITMQ_URL` from `.env` and skip without them. End to end, against the running services:
`node scripts/e2e-payment.mjs`.

## Project layout

```text
apps/
  customer-web/          React + Vite, phone-first: stalls, cart, pay, live trackers
  stall-dashboard/       React + Vite: a stall's live board, menu and settings
services/
  menu-service/          Fastify + Prisma, schema "menu"
  order-service/         Fastify + Prisma, schema "orders"; payment consumer, expiry job
  payment-service/       Fastify + Prisma, schema "payments"; payments and their outbox
  notification-service/  Fastify; RabbitMQ consumer and Server-Sent Events
packages/
  shared/                the contract (Zod schemas for events and REST bodies), the outbox relay
  ui/                    shared React components and design tokens
scripts/                 end-to-end check, Render deploy, coverage summary
render.yaml              the four services on Render
```

Each service with a database follows the same shape: `app.ts` (routes, built from injected dependencies),
`*-store.ts` (the Prisma data access), `schemas.ts` (Zod request and response schemas, also used
for the OpenAPI docs) and `index.ts` (configuration and wiring).

**Tech stack:** TypeScript and npm workspaces on Node 22; React, Vite, TanStack Query and React
Router; Fastify, Zod, Prisma and rabbitmq-client; PostgreSQL 16 and RabbitMQ; Vitest and Testing
Library; ESLint and Prettier; GitHub Actions, Docker, Render, Neon, CloudAMQP and Cloudflare.

## Known limitations and next steps

- **No sign-in for stalls, on purpose.** The dashboard is open so that anyone trying the demo can
  pick a stall and run it: move orders along, mark dishes sold out, open or close, pause new
  orders. A real deployment would add sign-in per stall (for example a PIN that returns a signed
  token, checked by each service). What customers pay or can buy is different: changing prices or
  adding dishes needs an admin key, and without one configured it is turned off.
- **Stripe isn't implemented.** The provider interface already has a `handleWebhook` method for
  it; the webhook route and signature checks are still to do.
- **One database user for all services.** Separate users per schema would enforce the ownership
  rule in the database, not just by convention.
- **The outbox relay assumes one instance** of each service. Several would occasionally send an
  event twice (harmless, consumers deduplicate), but they would need `SKIP LOCKED` claims to share
  the work.
