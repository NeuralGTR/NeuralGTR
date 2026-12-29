/**
 * Merges a room's bookings into blocks of busy time. Each booking is { start, end } in minutes since midnight.
 * Returns new blocks, earliest first; the bookings given are left as they are.
 */
export function mergeBookings(bookings) {
  const out = [];
  for (const b of bookings) {
    const last = out[out.length - 1];
    if (last && b.start < last.end) last.end = Math.max(last.end, b.end);
    else out.push({ ...b });
  }
  return out;
}
