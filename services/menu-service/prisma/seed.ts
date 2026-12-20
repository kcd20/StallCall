// Seeds menu-service with demo data. Safe to re-run: it wipes the menu tables first.
// Stall names are fictional; prices are typical hawker prices in SGD cents.
import { createDb } from '../src/db.js';

const HAWKER_CENTRE = 'Maxwell Food Centre';

const stalls = [
  {
    name: 'Ah Kow Hainanese Chicken Rice',
    stallNumber: '#01-05',
    // Its photo on the customers' stall list.
    photoDish: 'Steamed Chicken Rice',
    cuisine: 'Chicken Rice',
    avgPrepMinutes: 5,
    dishes: [
      {
        name: 'Steamed Chicken Rice',
        isFeatured: true,
        description: 'Poached chicken, fragrant rice, chilli and ginger',
        priceCents: 550,
        imageUrl: '/images/dishes/steamed-chicken-rice.jpg',
      },
      {
        name: 'Roasted Chicken Rice',
        isFeatured: true,
        description: 'Crispy-skin roasted chicken with rice',
        priceCents: 550,
        imageUrl: '/images/dishes/roasted-chicken-rice.jpg',
      },
      {
        name: 'Half Chicken',
        description: 'Steamed or roasted, serves 2-3',
        priceCents: 1800,
        imageUrl: '/images/dishes/half-chicken.jpg',
      },
      {
        name: 'Oyster Sauce Kailan',
        description: 'Blanched kailan with oyster sauce',
        priceCents: 500,
        imageUrl: '/images/dishes/oyster-sauce-kailan.jpg',
      },
    ],
  },
  {
    name: 'Lim Brothers Char Kway Teow',
    stallNumber: '#01-17',
    // Its photo on the customers' stall list.
    photoDish: 'Char Kway Teow (Small)',
    cuisine: 'Char Kway Teow',
    avgPrepMinutes: 10,
    dishes: [
      {
        name: 'Char Kway Teow (Small)',
        isFeatured: true,
        description: 'Wok-fried flat rice noodles with cockles and lap cheong',
        priceCents: 500,
        imageUrl: '/images/dishes/char-kway-teow-small.jpg',
      },
      {
        name: 'Char Kway Teow (Large)',
        description: 'Wok-fried flat rice noodles with cockles and lap cheong',
        priceCents: 700,
        imageUrl: '/images/dishes/char-kway-teow-large.jpg',
      },
      {
        name: 'Fried Carrot Cake (Black)',
        isFeatured: true,
        description: 'Radish cake fried with sweet dark sauce',
        priceCents: 450,
        imageUrl: '/images/dishes/fried-carrot-cake-black.jpg',
      },
    ],
  },
  {
    name: 'Katong Corner Laksa',
    stallNumber: '#01-42',
    // Its photo on the customers' stall list.
    photoDish: 'Laksa',
    cuisine: 'Laksa',
    avgPrepMinutes: 7,
    dishes: [
      {
        name: 'Laksa',
        isFeatured: true,
        description: 'Spicy coconut curry broth, thick bee hoon, prawns, cockles',
        priceCents: 600,
        imageUrl: '/images/dishes/laksa.jpg',
      },
      {
        name: 'Laksa (Large)',
        description: 'Bigger bowl with extra prawns',
        priceCents: 800,
        imageUrl: '/images/dishes/laksa-large.jpg',
      },
      {
        name: 'Mee Siam',
        isFeatured: true,
        description: 'Rice vermicelli in tangy tamarind gravy',
        priceCents: 500,
        imageUrl: '/images/dishes/mee-siam.jpg',
      },
      {
        name: 'Otah (2 pcs)',
        description: 'Grilled spiced fish cake',
        priceCents: 300,
        imageUrl: '/images/dishes/otah.jpg',
      },
    ],
  },
  {
    name: 'Kopi Kaki Drinks',
    stallNumber: '#01-88',
    // Its photo on the customers' stall list.
    photoDish: 'Kopi',
    cuisine: 'Drinks',
    avgPrepMinutes: 2,
    dishes: [
      {
        name: 'Kopi',
        isFeatured: true,
        description: 'Coffee with condensed milk',
        priceCents: 150,
        imageUrl: '/images/dishes/kopi.jpg',
      },
      {
        name: 'Teh Peng',
        description: 'Iced milk tea',
        priceCents: 200,
        imageUrl: '/images/dishes/teh-peng.jpg',
      },
      {
        name: 'Milo Dinosaur',
        description: 'Iced Milo topped with Milo powder',
        priceCents: 350,
        imageUrl: '/images/dishes/milo-dinosaur.jpg',
      },
      {
        name: 'Fresh Sugarcane Juice',
        isFeatured: true,
        description: 'Freshly pressed, served cold',
        priceCents: 250,
        imageUrl: '/images/dishes/sugarcane-juice.jpg',
      },
      {
        name: 'Lime Juice',
        description: 'Calamansi lime with sour plum',
        priceCents: 200,
        imageUrl: '/images/dishes/lime-juice.jpg',
      },
    ],
  },
];

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not set');

const db = createDb(databaseUrl);

try {
  await db.$transaction(async (tx) => {
    await tx.dish.deleteMany();
    await tx.stall.deleteMany();

    for (const { dishes, photoDish, ...stall } of stalls) {
      const created = await tx.stall.create({
        data: {
          ...stall,
          hawkerCentre: HAWKER_CENTRE,
          // On the menu in the order listed here.
          dishes: { create: dishes.map((dish, position) => ({ ...dish, position })) },
        },
        select: { id: true, dishes: { select: { id: true, name: true } } },
      });
      await tx.stall.update({
        where: { id: created.id },
        data: { photoDishId: created.dishes.find((dish) => dish.name === photoDish)?.id ?? null },
      });
    }
  });

  const [stallCount, dishCount] = await Promise.all([db.stall.count(), db.dish.count()]);
  console.log(`Seeded ${stallCount} stalls and ${dishCount} dishes at ${HAWKER_CENTRE}.`);
} finally {
  await db.$disconnect();
}
