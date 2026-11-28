// A value worked out from the sync state (store.js syncState) that a view keeps current: it is read
// again after every change the store announces (a sync starting or ending, going on or offline, a
// write), and the view redraws only when the value itself changed.
import { useEffect, useState } from 'preact/hooks';
import { subscribe, syncState } from './store.js';

export function useSyncValue(read) {
  const [v, setV] = useState(() => read(syncState));
  useEffect(() => {
    const again = () => setV(read(syncState));
    again();   // anything that changed between the first draw and now
    return subscribe(again);
  }, []);
  return v;
}
