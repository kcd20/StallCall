import { useMutation, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  ApiError,
  fetchStall,
  fetchStalls,
  placeCheckout,
  type NewCheckout,
  type Stall,
  type StallDetail,
} from './api.ts';
import { BackLink } from './BackLink.tsx';
import {
  byStall,
  MAX_QUANTITY,
  totalCents,
  unavailableItems,
  type Cart,
  type CartItem,
} from './cart/cart.ts';
import { useCart } from './cart/useCart.ts';
import { formatTime } from './deadline.ts';
import { rememberCheckout } from './recent-checkouts.ts';
import { formatPrice } from './money.ts';
import { stallState } from './stall-state.ts';
import { useNow } from './useNow.ts';
import { useQueues } from './useQueues.ts';
import styles from './OrderReview.module.css';

// Matches customerName in order-service: 1 to 50 characters after trimming.
const MAX_NAME_LENGTH = 50;

// Review everything in the order, grouped by stall, enter a pickup name and
// place it all as one checkout (screens C4 / C4b).
export function OrderReview() {
  const { cart } = useCart();
  if (cart.items.length === 0) return <EmptyOrder />;
  return <ReviewForm cart={cart} />;
}

function ReviewForm({ cart }: { cart: Cart }) {
  const { dispatch } = useCart();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  // Names, numbers and open/closed for every stall; usually already cached.
  const stalls = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls });
  const findStall = (id: string) => stalls.data?.find((stall) => stall.id === id);

  const groups = byStall(cart);

  // The cart keeps each dish as it was when added, which may be hours ago.
  // Fetch each stall's menu as it is now (cached menus show at once and are
  // refetched) and bring the cart's prices up to date, so the total shown is
  // what the customer will pay. If a menu can't be fetched, the cart stays as
  // it is; order-service checks and prices the order itself either way.
  const menus = useQueries({
    queries: groups.map(({ stallId }) => ({
      queryKey: ['stall', stallId],
      queryFn: () => fetchStall(stallId),
    })),
    combine: loadedMenus,
  });
  useEffect(() => {
    const dishes = menus.flatMap((menu) => menu.dishes);
    if (dishes.length > 0) dispatch({ type: 'reprice', dishes });
  }, [menus, dispatch]);
  // Removed from the menu or sold out since they were added: order-service
  // would refuse the order, so say so now.
  const unavailable = unavailableItems(cart, menus);
  const unavailableIds = new Set(unavailable.map((item) => item.dishId));
  // The prices the customer saw on arriving here, to say which ones changed.
  const [pricesOnArrival] = useState(
    () => new Map(cart.items.map((item) => [item.dishId, item.unitPriceCents])),
  );
  const repriced = cart.items.flatMap((item) => {
    const was = pricesOnArrival.get(item.dishId);
    return was !== undefined && was !== item.unitPriceCents ? [{ ...item, was }] : [];
  });

  // Ticks, so a stall's pause ends on screen when it ends.
  const now = useNow(15_000);
  const inOrder = groups
    .map((group) => findStall(group.stallId))
    .filter((stall): stall is Stall => stall !== undefined);
  const closedStalls = inOrder.filter((stall) => !stall.isOpen);
  const pausedStalls = inOrder.filter((stall) => stallState(stall, now).pausedUntil !== null);
  const blocked = closedStalls.length + pausedStalls.length + unavailable.length > 0;
  // The slowest stall (queue included) decides when everything is ready.
  const { waitMinutes } = useQueues();
  const slowestMinutes = Math.max(0, ...inOrder.map((stall) => waitMinutes(stall)));

  const checkout = useMutation({
    mutationFn: (newCheckout: NewCheckout) => placeCheckout(newCheckout),
    onSuccess: (placed) => {
      // So the customer can find these orders again after closing the app.
      rememberCheckout(placed.id);
      dispatch({ type: 'clear' });
      // replace: Back from the Pay screen skips this now-empty screen.
      navigate(`/checkouts/${placed.id}/pay`, { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const customerName = name.trim();
    if (!customerName) {
      setNameError('Enter a name so the stalls can call you.');
      return;
    }
    setNameError(null);
    checkout.mutate({
      customerName,
      orders: groups.map(({ stallId, items }) => ({
        stallId,
        items: items.map(({ dishId, quantity }) => ({ dishId, quantity })),
      })),
    });
  }

  const total = formatPrice(totalCents(cart.items));

  return (
    <form className={styles.review} onSubmit={submit} noValidate>
      <header className={styles.header}>
        <BackLink to="/" label="Back to stalls" />
        <div>
          <h1>Your order</h1>
          <p>{groups.length === 1 ? '1 stall' : `${groups.length} stalls`}</p>
        </div>
      </header>

      {groups.map(({ stallId, items }) => (
        <StallGroup
          key={stallId}
          stallId={stallId}
          stall={findStall(stallId)}
          items={items}
          unavailableIds={unavailableIds}
          now={now}
        />
      ))}

      <Link to="/" className={styles.addStall}>
        + Add from another stall
      </Link>

      <div className={styles.field}>
        <label htmlFor="pickup-name">Pickup name</label>
        <input
          id="pickup-name"
          name="customerName"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_NAME_LENGTH}
          autoComplete="given-name"
          aria-invalid={nameError !== null}
          aria-describedby="pickup-name-help"
        />
        <span id="pickup-name-help" className={nameError ? styles.fieldError : styles.fieldHelp}>
          {nameError ?? 'Every stall will call this name.'}
        </span>
      </div>

      {repriced.length > 0 && (
        <p className={styles.notice} role="status">
          {priceChangeMessage(repriced)}
        </p>
      )}

      <div className={styles.total}>
        <span>Total</span>
        <span className={styles.totalAmount}>{total}</span>
      </div>

      {checkout.isError && (
        <p className={styles.error} role="alert">
          {placeErrorMessage(checkout.error)}
        </p>
      )}
      {closedStalls.length > 0 && (
        <p className={styles.error} role="alert">
          {closedStalls.map((stall) => stall.name).join(' and ')}{' '}
          {closedStalls.length === 1 ? 'has' : 'have'} closed. Remove{' '}
          {closedStalls.length === 1 ? 'its' : 'their'} dishes to order the rest.
        </p>
      )}
      {unavailable.length > 0 && (
        <p className={styles.error} role="alert">
          {unavailableMessage(unavailable)}
        </p>
      )}
      {pausedStalls.map((stall) => (
        <p key={stall.id} className={styles.error} role="alert">
          {stall.name} has paused new orders until {formatTime(stallState(stall, now).pausedUntil!)}
          . Remove its dishes, or try again then.
        </p>
      ))}

      <button type="submit" className={styles.placeOrder} disabled={checkout.isPending || blocked}>
        <span>{checkout.isPending ? 'Placing order…' : 'Continue to payment'}</span>
        <span className={styles.placeOrderTotal}>{total}</span>
      </button>
      {slowestMinutes > 0 && !blocked && (
        <p className={styles.eta}>Usually ready in about {slowestMinutes} min</p>
      )}
    </form>
  );
}

interface StallGroupProps {
  stallId: string;
  stall: Stall | undefined; // still loading, or menu-service is down
  items: CartItem[];
  // Dishes the stall no longer offers.
  unavailableIds: ReadonlySet<string>;
  now: number;
}

// One stall's part of the order: what becomes that stall's own order.
function StallGroup({ stallId, stall, items, unavailableIds, now }: StallGroupProps) {
  const name = stall?.name ?? 'Stall';
  // Unknown (still loading): assume it's taking orders.
  const state = stall ? stallState(stall, now) : { takingOrders: true, pausedUntil: null };
  const label = state.pausedUntil
    ? `Paused till ${formatTime(state.pausedUntil)}`
    : state.takingOrders
      ? stall?.stallNumber
      : 'Closed';

  return (
    <section className={styles.card} aria-label={name} data-closed={!state.takingOrders}>
      <div className={styles.stallTop}>
        <h2>{name}</h2>
        <span className={styles.stallMeta}>{label}</span>
      </div>
      <ul className={styles.items}>
        {items.map((item) => (
          <li key={item.dishId}>
            <ItemRow item={item} unavailable={unavailableIds.has(item.dishId)} />
          </li>
        ))}
      </ul>
      <div className={styles.stallBottom}>
        <Link to={`/stalls/${stallId}`} className={styles.addMore}>
          + Add more <span className={styles.srOnly}>from {name}</span>
        </Link>
        <span className={styles.subtotal}>{formatPrice(totalCents(items))}</span>
      </div>
    </section>
  );
}

function ItemRow({ item, unavailable }: { item: CartItem; unavailable: boolean }) {
  const { dispatch } = useCart();

  return (
    <article className={styles.item} aria-label={item.dishName} data-unavailable={unavailable}>
      <div className={styles.itemTop}>
        <h3>{item.dishName}</h3>
        <span className={styles.itemPrice}>{formatPrice(item.unitPriceCents * item.quantity)}</span>
      </div>
      {unavailable && <p className={styles.itemUnavailable}>No longer available</p>}
      <div className={styles.stepper}>
        <button
          type="button"
          onClick={() => dispatch({ type: 'decrease', dishId: item.dishId })}
          aria-label={item.quantity === 1 ? `Remove ${item.dishName}` : `One less ${item.dishName}`}
        >
          <span aria-hidden="true">−</span>
        </button>
        <span className={styles.quantity}>{item.quantity}</span>
        <button
          type="button"
          onClick={() => dispatch({ type: 'increase', dishId: item.dishId })}
          disabled={unavailable || item.quantity >= MAX_QUANTITY}
          aria-label={`One more ${item.dishName}`}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    </article>
  );
}

function EmptyOrder() {
  return (
    <div className={styles.empty}>
      <header className={styles.header}>
        <BackLink to="/" label="Back to stalls" />
        <h1>Your order</h1>
      </header>
      <div className={styles.emptyBody}>
        <h2>Your tray is empty</h2>
        <p>Add a dish from any stall and it’ll show up here.</p>
        <Link to="/" className={styles.browse}>
          Browse stalls
        </Link>
      </div>
    </div>
  );
}

// The stalls' menus fetched so far. Outside the component so its reference
// is stable: useQueries then only recomputes it when a menu changes.
function loadedMenus(results: UseQueryResult<StallDetail>[]): StallDetail[] {
  return results.flatMap((result) => (result.data ? [result.data] : []));
}

// e.g. "Teh Peng and Otah are no longer available. Remove them to order the rest."
function unavailableMessage(items: CartItem[]): string {
  const names = items.map((item) => item.dishName).join(' and ');
  return items.length === 1
    ? `${names} is no longer available. Remove it to order the rest.`
    : `${names} are no longer available. Remove them to order the rest.`;
}

// e.g. "Prices have changed since you added this dish: Katong Laksa is now
// S$7.00 (was S$6.50)."
function priceChangeMessage(repriced: (CartItem & { was: number })[]): string {
  const changes = repriced.map(
    (item) =>
      `${item.dishName} is now ${formatPrice(item.unitPriceCents)} (was ${formatPrice(item.was)})`,
  );
  const dishes = repriced.length === 1 ? 'this dish' : 'these dishes';
  return `Prices have changed since you added ${dishes}: ${changes.join('; ')}.`;
}

function placeErrorMessage(error: Error): string {
  // The menu changed since the cart was filled, e.g. "Katong Corner Laksa is
  // closed" or "Barley Water is no longer available": say exactly what.
  if (error instanceof ApiError && error.status === 409 && error.serverMessage) {
    return `${error.serverMessage}. Update your order and try again.`;
  }
  if (error instanceof ApiError && error.status === 400) {
    // The server refused the order itself; retrying won't help.
    return 'The stalls couldn’t accept this order. Check the menus and try again.';
  }
  return 'Couldn’t place your order. Check your connection and try again.';
}
