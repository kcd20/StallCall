// Limits on a stall's menu. No dependencies: safe to import in the browser
// apps as '@stallcall/shared/menu-limits' without pulling in Zod and every
// schema (as importing from '@stallcall/shared' does).

// The stall list previews this many dishes, so a stall features at most this many.
export const MAX_FEATURED_DISHES = 3;
