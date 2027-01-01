import { type LatLng, type OfferedOrder, offeredOrderWords } from '@skating/core';

/**
 * What a list is in order of, over it: in the same words over every one that has an order, so somebody who
 * found the lake by a bay can tell why these come first. `now` is where the report has them getting on since.
 */
export function ListOrder({
  order,
  now,
}: {
  order: OfferedOrder | undefined;
  now?: LatLng | undefined;
}) {
  return order === undefined ? null : (
    <p data-slot="list-order" className="m-0 text-assist text-fg2 [text-wrap:pretty]">
      {offeredOrderWords(order, now ?? order.near)}
    </p>
  );
}
