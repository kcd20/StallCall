import { useMemo, useReducer, type ReactNode } from 'react';
import { cartReducer, emptyCart, type Cart } from './cart.ts';
import { CartContext } from './cart-context.ts';

// Holds the cart for every screen below it. The cart lives in memory only:
// reloading the page empties it.
// `initialCart` lets tests start with dishes already added.
export function CartProvider({
  children,
  initialCart = emptyCart,
}: {
  children: ReactNode;
  initialCart?: Cart;
}) {
  const [cart, dispatch] = useReducer(cartReducer, initialCart);
  const value = useMemo(() => ({ cart, dispatch }), [cart]);
  return <CartContext value={value}>{children}</CartContext>;
}
