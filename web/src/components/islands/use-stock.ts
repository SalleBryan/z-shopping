// Stock for an island: the numbers the page was built with, replaced by the
// live ones as soon as they arrive.
import { useEffect, useState } from 'preact/hooks';
import { fetchAvailability, type Availability } from '@/lib/inventory';

type Stock = Record<string, Availability>;

/** The stock of some products, and a way to put in newer numbers the page has just learned. */
export function useStock(snapshot: Stock, ids: string[]): [Stock, (newer: Stock) => void] {
  const [stock, setStock] = useState(snapshot);
  const put = (newer: Stock) => setStock((s) => ({ ...s, ...newer }));
  useEffect(() => {
    let gone = false;
    fetchAvailability(ids).then((live) => !gone && live && put(live));
    return () => void (gone = true);
  }, [ids.join(',')]);
  return [stock, put];
}
