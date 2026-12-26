import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

/** The spinner needs a moment to settle: told to stop sooner, iOS can leave the list pulled down. */
const MIN_MS = 600;
/** A slow connection doesn't hold the list down: the refresh carries on by itself. */
const MAX_MS = 8000;

/**
 * Props for a RefreshControl. The spinner shows only for a pull made on this screen, never for the
 * library's own background refreshes: iOS pulls the list down for those too, and leaves it stuck there
 * when the screen isn't the one showing.
 */
export function usePullToRefresh(run: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const pull = useRef(0);

  // Leaving the screen half way through: let go now, while the list can still slide back.
  useFocusEffect(
    useCallback(
      () => () => {
        pull.current++;
        setRefreshing(false);
      },
      [],
    ),
  );

  const onRefresh = () => {
    const mine = ++pull.current;
    setRefreshing(true);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const work = Promise.all([run().catch(() => {}), wait(MIN_MS)]);
    void Promise.race([work, wait(MAX_MS)]).then(() => {
      if (mine === pull.current) setRefreshing(false);
    });
  };
  return { refreshing, onRefresh };
}
