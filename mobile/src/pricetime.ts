// When a market price was struck, in India time.
/** "3:29 pm" for a price from today, "20 Nov, 3:29 pm" for an older one, both in India time. */
export function priceTime(at: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  // India has no daylight saving, so a fixed offset gives its wall clock on any device.
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60000);
  const a = ist(at);
  const n = ist(new Date());
  const h = a.getUTCHours() % 12 || 12;
  const time = `${h}:${pad(a.getUTCMinutes())} ${a.getUTCHours() < 12 ? "am" : "pm"}`;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const same = a.getUTCFullYear() === n.getUTCFullYear() && a.getUTCMonth() === n.getUTCMonth() && a.getUTCDate() === n.getUTCDate();
  return same ? time : `${a.getUTCDate()} ${MON[a.getUTCMonth()]}, ${time}`;
}
