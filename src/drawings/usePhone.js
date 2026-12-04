import { useEffect, useState } from 'react';

// A phone either way up: narrow, or short and worked with a finger.
export const PHONE_QUERY = '(max-width: 700px), (pointer: coarse) and (max-height: 520px)';

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE_QUERY) : null);

export default function usePhone() {
  const [phone, setPhone] = useState(() => !!query()?.matches);
  useEffect(() => {
    const list = query();
    if (!list) return undefined;
    const change = () => setPhone(list.matches);
    list.addEventListener?.('change', change);
    return () => list.removeEventListener?.('change', change);
  }, []);
  return phone;
}
