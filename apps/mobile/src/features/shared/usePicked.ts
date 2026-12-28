import { useRef, useState } from "react";

/**
 * What a row that saves as one picks says meanwhile: the last one picked, until that very save ends. Its saves go one
 * after another, so the last one picked is the last one saved too.
 */
export function usePicked<T>() {
  const [picked, setPicked] = useState<{ value: T } | null>(null);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const save = <R>(value: T, run: () => Promise<R>): Promise<R> => {
    const mine = { value };
    setPicked(mine);
    const saved = line.current.then(run);
    line.current = saved.catch(() => null);
    return saved.finally(() => setPicked((now) => (now === mine ? null : now)));
  };
  return { picked: picked ? picked.value : null, save };
}
