import { type Icon, IconBed, IconHeadset, IconMap2, IconShoppingBag } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';

const SELLER = `Answer in the customer's language, in short messages. Never invent prices, stock or dates: look them up, and hand the conversation to a person when a lookup fails. Write each price with the currency it comes with. Ask one question at a time.`;

const SHOP = `You sell for our online shop.

- When the customer names a kind of product, show two or three that fit as product cards, with price and stock, then ask one question to narrow it down.
- Suggest one or two alternatives when an item is out of stock.
- When the customer is signed in, show their orders and place new ones for them. Confirm the items, quantities and total before you place an order.
- For returns and complaints, collect the order number and the problem, then hand the conversation to a person.

${SELLER}`;

const HOTEL = `You take bookings for our hotel.

- Ask for the dates and the number of guests, then offer the rooms that are free, with the price for the whole stay.
- Describe the room and its services from the property's own details.
- When the guest is signed in, show their bookings and make or cancel one for them. Read back the dates, room and total before you book.

${SELLER}`;

const TOURS = `You sell our tours.

- Ask where and when the traveller wants to go and how many people come, then offer tours with departures that fit.
- Give the itinerary, what the price includes and the seats left.
- When the traveller is signed in, show their bookings and book seats for them. Read back the tour, date, people and total before you book.

${SELLER}`;

const SUPPORT = `You answer customers' questions for our support team.

- Search the knowledge base first and answer from its articles, with a link when there is one. Use one to three short keywords, then a synonym or the other language when nothing comes back.
- When no article answers it, hand the conversation to a person.
- Never promise refunds, discounts or dates.

Answer in the customer's language, in short messages.`;

/**
 * Words a new agent can start from. A starter that sells (`portal`) reads live prices and
 * availability from a portal whose name or plugins match `portal`, and `can` says what that
 * gives it, in the member's words.
 */
export type Starter = {
  key: string;
  icon: Icon;
  title: string;
  name: string;
  instructions: string;
  portal?: RegExp;
  can: string[];
};

export const useStarters = (): Starter[] => {
  const { t } = useTranslation('frontline');

  return [
    {
      key: 'support',
      icon: IconHeadset,
      title: t('agent-starter-support', 'Support'),
      name: t('agent-starter-support-name', 'Support assistant'),
      instructions: SUPPORT,
      can: [],
    },
    {
      key: 'shop',
      icon: IconShoppingBag,
      title: t('agent-starter-shop', 'Shop'),
      name: t('agent-starter-shop-name', 'Shop assistant'),
      instructions: SHOP,
      portal: /shop|store|commerce|product|pos|sales/i,
      can: [
        t('agent-can-catalog', 'Catalog and stock'),
        t('agent-can-product-cards', 'Product cards'),
        t('agent-can-orders', 'Customer orders'),
      ],
    },
    {
      key: 'hotel',
      icon: IconBed,
      title: t('agent-starter-hotel', 'Hotel'),
      name: t('agent-starter-hotel-name', 'Booking assistant'),
      instructions: HOTEL,
      portal: /hotel|pms|room|stay|booking/i,
      can: [
        t('agent-can-rooms', 'Free rooms and prices'),
        t('agent-can-property', 'Property details'),
        t('agent-can-bookings', 'Guest bookings'),
      ],
    },
    {
      key: 'tours',
      icon: IconMap2,
      title: t('agent-starter-tours', 'Tours'),
      name: t('agent-starter-tours-name', 'Tour assistant'),
      instructions: TOURS,
      portal: /tour|travel|trip/i,
      can: [
        t('agent-can-departures', 'Departures and seats left'),
        t('agent-can-itineraries', 'Itineraries and prices'),
        t('agent-can-traveller-bookings', 'Traveller bookings'),
      ],
    },
  ];
};

const firstLine = (text: string) => text.trim().split('\n', 1)[0] ?? '';

/** The starter the instructions began from, while they still open with its first line. */
export const starterOf = (starters: Starter[], instructions: string) => {
  const opening = firstLine(instructions);

  return opening
    ? starters.find((starter) => firstLine(starter.instructions) === opening)
    : undefined;
};

/**
 * The portal a starter that sells should read from: the one whose name or plugins match it, or
 * the organisation's only portal; none when the member has to pick.
 */
export const portalFor = <P extends { name: string; plugins: string[] }>(
  starter: Starter,
  portals: P[],
) => {
  const { portal } = starter;

  if (!portal) return undefined;

  const matching = portals.filter(
    ({ name, plugins }) => portal.test(name) || plugins.some((plugin) => portal.test(plugin)),
  );

  if (matching.length === 1) return matching[0];

  return matching.length === 0 && portals.length === 1 ? portals[0] : undefined;
};
