import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, fetchStall, placeOrder, type NewOrder } from './api.ts';
import { BackLink } from './BackLink.tsx';
import { MAX_QUANTITY, totalCents, type Cart, type CartItem } from './cart/cart.ts';
import { useCart } from './cart/useCart.ts';
import { formatPrice } from './money.ts';
import styles from './OrderReview.module.css';

// Matches customerName in order-service: 1 to 50 characters after trimming.
const MAX_NAME_LENGTH = 50;

// Review the order, enter a pickup name and place it (screens C4 / C4b).
export function OrderReview() {
  const { cart } = useCart();
  if (cart.stallId === null) return <EmptyOrder />;
  return <ReviewForm cart={cart} stallId={cart.stallId} />;
}

function ReviewForm({ cart, stallId }: { cart: Cart; stallId: string }) {
  const { dispatch } = useCart();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  // Usually already cached from the menu screen, so this is instant.
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });
  const isClosed = stall.data?.isOpen === false;

  const order = useMutation({
    mutationFn: (newOrder: NewOrder) => placeOrder(newOrder),
    onSuccess: (placed) => {
      dispatch({ type: 'clear' });
      // replace: Back from the tracker goes to the menu, not this emptied screen.
      navigate(`/orders/${placed.id}`, { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const customerName = name.trim();
    if (!customerName) {
      setNameError('Enter a name so the stall can call you.');
      return;
    }
    setNameError(null);
    order.mutate({
      stallId,
      customerName,
      items: cart.items.map(({ dishId, dishName, unitPriceCents, quantity }) => ({
        dishId,
        dishName,
        unitPriceCents,
        quantity,
      })),
    });
  }

  const total = formatPrice(totalCents(cart));

  return (
    <form className={styles.review} onSubmit={submit} noValidate>
      <header className={styles.header}>
        <BackLink to={`/stalls/${stallId}`} label="Back to the menu" />
        <div>
          <h1>Your order</h1>
          {stall.data && (
            <p>
              {stall.data.name} · {stall.data.stallNumber}
            </p>
          )}
        </div>
      </header>

      <section className={styles.card} aria-label="Items">
        <ul className={styles.items}>
          {cart.items.map((item) => (
            <li key={item.dishId}>
              <ItemRow item={item} />
            </li>
          ))}
        </ul>
        <Link to={`/stalls/${stallId}`} className={styles.addMore}>
          + Add more{stall.data ? ` from ${stall.data.name}` : ''}
        </Link>
      </section>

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
          {nameError ?? 'The stall will call this name.'}
        </span>
      </div>

      <div className={styles.total}>
        <span>Total</span>
        <span className={styles.totalAmount}>{total}</span>
      </div>

      {order.isError && (
        <p className={styles.error} role="alert">
          {placeOrderErrorMessage(order.error)}
        </p>
      )}
      {isClosed && (
        <p className={styles.error} role="alert">
          {stall.data?.name} has closed, so it can’t take orders right now.
        </p>
      )}

      {/* TODO(payment): this becomes "Continue to payment" once payment-service is wired in. */}
      <button type="submit" className={styles.placeOrder} disabled={order.isPending || isClosed}>
        <span>{order.isPending ? 'Placing order…' : 'Place order'}</span>
        <span className={styles.placeOrderTotal}>{total}</span>
      </button>
      {stall.data && !isClosed && (
        <p className={styles.eta}>Usually ready in about {stall.data.avgPrepMinutes} min</p>
      )}
    </form>
  );
}

function ItemRow({ item }: { item: CartItem }) {
  const { dispatch } = useCart();

  return (
    <article className={styles.item} aria-label={item.dishName}>
      <div className={styles.itemTop}>
        <h2>{item.dishName}</h2>
        <span className={styles.itemPrice}>{formatPrice(item.unitPriceCents * item.quantity)}</span>
      </div>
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
          disabled={item.quantity >= MAX_QUANTITY}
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

function placeOrderErrorMessage(error: Error): string {
  if (error instanceof ApiError && error.status === 400) {
    // The server refused the order itself (e.g. a price changed); retrying won't help.
    return 'The stall couldn’t accept this order. Go back to the menu and try again.';
  }
  return 'Couldn’t place your order. Check your connection and try again.';
}
