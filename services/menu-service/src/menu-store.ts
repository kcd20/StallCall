import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';
import { menuPreview } from './menu-preview.js';
// The API shapes come from the Zod schemas, not from Prisma, so adding a
// database column never changes the API by accident.
import { MAX_FEATURED_DISHES } from './schemas.js';
import type {
  CreateDishBody,
  Dish,
  StallDetail,
  StallListItem,
  StallSummary,
  UpdateDishBody,
  UpdateStallBody,
} from './schemas.js';

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
// Methods return null when the stall or dish doesn't exist.
export interface MenuStore {
  listStalls(): Promise<StallListItem[]>;
  getStall(id: string): Promise<StallDetail | null>;
  updateStall(id: string, changes: UpdateStallBody): Promise<StallSummary | null>;
  createDish(stallId: string, dish: CreateDishBody): Promise<Dish | null>;
  updateDish(id: string, changes: UpdateDishBody): Promise<Dish | null>;
  // 'too-many': the stall already features MAX_FEATURED_DISHES other dishes.
  setDishFeatured(id: string, isFeatured: boolean): Promise<Dish | null | 'too-many'>;
}

// Prisma gives a Date; the API sends an ISO 8601 string in UTC.
function stallToApi<T extends { pausedUntil: Date | null }>({ pausedUntil, ...stall }: T) {
  return { ...stall, pausedUntil: pausedUntil?.toISOString() ?? null };
}

// What the database changes for an UpdateStallBody: a pause of N minutes is
// stored as the time it ends, worked out on the server's clock.
function stallChanges({ pauseMinutes, ...changes }: UpdateStallBody, now = Date.now()) {
  return {
    ...definedOnly(changes),
    ...(pauseMinutes === undefined
      ? {}
      : { pausedUntil: pauseMinutes > 0 ? new Date(now + pauseMinutes * 60_000) : null }),
  };
}

const stallSummaryFields = {
  id: true,
  name: true,
  stallNumber: true,
  hawkerCentre: true,
  cuisine: true,
  isOpen: true,
  avgPrepMinutes: true,
  imageUrl: true,
  pausedUntil: true,
} as const;

const dishFields = {
  id: true,
  name: true,
  description: true,
  priceCents: true,
  isAvailable: true,
  imageUrl: true,
  isFeatured: true,
} as const;

// Prisma error codes (https://www.prisma.io/docs/orm/reference/error-reference):
// P2025: the row to update doesn't exist.
// P2003: a foreign key points nowhere, e.g. a dish for a stall that doesn't exist.
function isMissingRow(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === 'P2025' || err.code === 'P2003')
  );
}

// Runs a write and turns "row not found" into null; other errors still throw.
async function nullIfMissing<T>(write: Promise<T>): Promise<T | null> {
  try {
    return await write;
  } catch (err) {
    if (isMissingRow(err)) return null;
    throw err;
  }
}

// Zod marks unsent fields as undefined; drop them so Prisma leaves those
// columns alone.
type DefinedOnly<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

function definedOnly<T extends object>(changes: T): DefinedOnly<T> {
  return Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as DefinedOnly<T>;
}

export function createPrismaMenuStore(db: Db): MenuStore {
  return {
    listStalls: async () =>
      (
        await db.stall.findMany({
          select: {
            ...stallSummaryFields,
            // Only what can be ordered now: the list shouldn't tempt with a sold-out dish.
            dishes: {
              where: { isAvailable: true },
              select: { name: true, imageUrl: true, priceCents: true },
              orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
            },
          },
          orderBy: [{ hawkerCentre: 'asc' }, { stallNumber: 'asc' }],
        })
      ).map(({ dishes, ...stall }) => ({ ...stallToApi(stall), ...menuPreview(dishes) })),

    getStall: async (id) => {
      const stall = await db.stall.findUnique({
        where: { id },
        select: {
          ...stallSummaryFields,
          // Also fetch this stall's dishes, in the same query.
          dishes: { select: dishFields, orderBy: { name: 'asc' } },
        },
      });
      return stall && stallToApi(stall);
    },

    updateStall: async (id, changes) => {
      const stall = await nullIfMissing(
        db.stall.update({ where: { id }, data: stallChanges(changes), select: stallSummaryFields }),
      );
      return stall && stallToApi(stall);
    },

    createDish: (stallId, dish) =>
      nullIfMissing(db.dish.create({ data: { ...dish, stallId }, select: dishFields })),

    updateDish: (id, changes) =>
      nullIfMissing(
        db.dish.update({ where: { id }, data: definedOnly(changes), select: dishFields }),
      ),

    // Two tablets featuring at the same moment could pass the count together
    // and make it 4; harmless, as the stall list only shows the first 3.
    setDishFeatured: (id, isFeatured) =>
      db.$transaction(async (tx) => {
        const dish = await tx.dish.findUnique({
          where: { id },
          select: { stallId: true, isFeatured: true },
        });
        if (!dish) return null;
        if (isFeatured && !dish.isFeatured) {
          const featured = await tx.dish.count({
            where: { stallId: dish.stallId, isFeatured: true },
          });
          if (featured >= MAX_FEATURED_DISHES) return 'too-many' as const;
        }
        return tx.dish.update({ where: { id }, data: { isFeatured }, select: dishFields });
      }),
  };
}
