export type SeatStatus = "unknown" | "open" | "nearlyFull" | "full";

export interface Seats {
  enrolled: number;
  capacity: number;
  status: SeatStatus;
  /** Seats still free; never negative, although enrolment can exceed capacity. */
  open: number;
}

const NEARLY_FULL_RATIO = 0.9;

/**
 * The one rule for how full a section is. A capacity of 0 means the numbers are not known (the
 * backend stores 0 for "unknown"), so there is nothing to compare. Over-enrolment such as
 * 127/125 is ordinary and counts as full.
 */
export function seatStatus(enrolled: number, capacity: number): SeatStatus {
  if (capacity <= 0) return "unknown";
  const ratio = enrolled / capacity;
  if (ratio >= 1) return "full";
  return ratio >= NEARLY_FULL_RATIO ? "nearlyFull" : "open";
}

export function openSeats(enrolled: number, capacity: number): number {
  return Math.max(0, capacity - enrolled);
}

/** A section can be watched only while it is full: an alert for a section with room is pointless. */
export function canWatch(enrolled: number, capacity: number): boolean {
  return seatStatus(enrolled, capacity) === "full";
}

export function toSeats(enrolled: number, capacity: number): Seats {
  return { enrolled, capacity, status: seatStatus(enrolled, capacity), open: openSeats(enrolled, capacity) };
}
