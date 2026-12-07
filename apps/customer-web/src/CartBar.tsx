import { Link } from 'react-router';
import { itemCount, totalCents } from './cart/cart.ts';
import { useCart } from './cart/useCart.ts';
import { formatPrice } from './money.ts';
import styles from './CartBar.module.css';

// Shows everything in the order, from every stall, and opens the review
// screen. Changes are announced politely to screen readers.
export function CartBar() {
  const { cart } = useCart();
  const count = itemCount(cart);
  const items = count === 1 ? '1 item' : `${count} items`;
  const total = formatPrice(totalCents(cart.items));

  return (
    // The slot keeps the end of the page clear of the floating bar, and only
    // takes up room while the bar is showing.
    <div className={count > 0 ? styles.cartBarSlot : undefined} aria-live="polite">
      {count > 0 && (
        <Link to="/order" className={styles.cartBar} aria-label={`View order, ${items}, ${total}`}>
          <span className={styles.cartCount} aria-hidden="true">
            {count}
          </span>
          <span className={styles.cartLabel}>View order</span>
          <span className={styles.cartTotal}>{total}</span>
        </Link>
      )}
    </div>
  );
}
