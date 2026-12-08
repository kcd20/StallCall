import { useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { cartReducer, type Cart } from './cart.ts';
import { CartContext } from './cart-context.ts';
import { loadCart, saveCart } from './saved-cart.ts';

// Holds the cart for every screen below it. It's saved on the device after
// every change, so closing the app doesn't empty it (see saved-cart.ts).
// `initialCart` lets tests start with dishes already added.
export function CartProvider({
  children,
  initialCart,
}: {
  children: ReactNode;
  initialCart?: Cart;
}) {
  const [cart, dispatch] = useReducer(cartReducer, initialCart, (given) => given ?? loadCart());
  useEffect(() => saveCart(cart), [cart]);
  const value = useMemo(() => ({ cart, dispatch }), [cart]);
  return <CartContext value={value}>{children}</CartContext>;
}
