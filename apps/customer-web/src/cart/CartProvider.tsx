import { useMemo, useReducer, type ReactNode } from 'react';
import { cartReducer, emptyCart } from './cart.ts';
import { CartContext } from './cart-context.ts';

// Holds the cart for every screen below it. The cart lives in memory only:
// reloading the page empties it.
export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const value = useMemo(() => ({ cart, dispatch }), [cart]);
  return <CartContext value={value}>{children}</CartContext>;
}
