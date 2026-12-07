import { createContext, type Dispatch } from 'react';
import type { Cart, CartAction } from './cart.ts';

export interface CartContextValue {
  cart: Cart;
  dispatch: Dispatch<CartAction>;
}

// null outside a <CartProvider>, so useCart() can say what went wrong.
export const CartContext = createContext<CartContextValue | null>(null);
