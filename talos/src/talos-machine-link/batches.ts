// Splits a feed's items into batches under a byte and item limit, so no one
// message is too big for the hub. An item bigger than the limit goes alone.
export type Batch<Item> = { items: Item[]; byteCount: number };

const byteCountOf = (item: unknown): number => Buffer.byteLength(JSON.stringify(item));

// One pass, filling the last batch in place: a feed can hold tens of thousands
// of items, and spreading per item would be quadratic.
export const batchBySize = <Item>(items: readonly Item[], maxBytes: number, maxItems: number): Batch<Item>[] => {
  const batches: Batch<Item>[] = [];
  for (const item of items) {
    const itemBytes = byteCountOf(item);
    const lastBatch = batches.at(-1);
    const fitsInLastBatch = lastBatch !== undefined && lastBatch.byteCount + itemBytes <= maxBytes && lastBatch.items.length < maxItems;
    if (fitsInLastBatch) {
      lastBatch.items.push(item);
      lastBatch.byteCount += itemBytes;
    } else {
      batches.push({ items: [item], byteCount: itemBytes });
    }
  }
  return batches;
};
