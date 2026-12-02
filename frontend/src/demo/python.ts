/**
 * How the Python backend writes values into JSON. Its formats differ from JavaScript's
 * (`toISOString` ends in "Z"; Python writes "+00:00" and six fractional digits), and the app must
 * parse what the backend really sends, so the demo writes them the Python way.
 *
 * Times are microseconds since the epoch, Python's own precision, so a timestamp read from a
 * fixture is written back unchanged.
 */
export type Micros = number;

export function microsOf(date: Date): Micros {
  return date.getTime() * 1000;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

function parts(micros: Micros) {
  const date = new Date(Math.floor(micros / 1000));
  const fraction = micros % 1_000_000;
  return {
    date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
    // Python leaves the fraction out when the microseconds are zero.
    time: `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${fraction === 0 ? "" : `.${pad(fraction, 6)}`}`,
  };
}

/**
 * `str(datetime)`: "2026-11-19 14:31:08.224117+00:00". Timestamp columns with a time zone carry
 * the offset; the naive review dates do not.
 */
export function pyStr(micros: Micros, { offset = true }: { offset?: boolean } = {}): string {
  const { date, time } = parts(micros);
  return `${date} ${time}${offset ? "+00:00" : ""}`;
}

/** `datetime.now(timezone.utc).isoformat()`: "2026-11-19T14:45:28.575567+00:00". */
export function pyIsoformat(micros: Micros): string {
  const { date, time } = parts(micros);
  return `${date}T${time}+00:00`;
}

const PY_DATETIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(\+00:00)?$/;

/** Reads `str(datetime)` back. A value without an offset is UTC, as the backend writes it. */
export function parsePyStr(text: string): Micros {
  const match = PY_DATETIME.exec(text);
  if (match === null) throw new Error(`Not a Python datetime: ${text}`);
  const [, date = "", time = "", fraction = ""] = match;
  return Date.parse(`${date}T${time}Z`) * 1000 + Number(fraction.padEnd(6, "0"));
}
