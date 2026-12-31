const long = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** A day of a project record, such as 2026-12-29, as the pages write it: December 29, 2026. */
export function longDate(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  // JavaScript reads February 30 as March 2.
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(`${day}T`)) throw new Error(`Invalid day: ${day}`);
  return long.format(date);
}
