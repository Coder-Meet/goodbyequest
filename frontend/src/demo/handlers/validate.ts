import type { RawValidationIssue } from "../contract";
import { BackendError } from "./http";

/**
 * Request validation the way FastAPI and Pydantic v2 do it, so a bad request gets the real 422
 * body: `{"detail": [{type, loc, msg, input, ctx?}]}`, with every problem in the request listed.
 * Only the coercions the routes need are modelled (numeric strings, the usual boolean spellings).
 *
 * Usage: read every field, then call `done()`, which throws the 422 if anything was wrong. A field
 * that failed reads as a neutral placeholder ("", 0, false, []) that is never used, because
 * `done()` throws before the handler gets that far.
 */

type Location = RawValidationIssue["loc"];
type JsonObject = Record<string, unknown>;
/** Reads one value: returns it, or records why it is invalid and returns the placeholder. */
type Reader<T> = (input: unknown, loc: Location) => T;

const TRUE_WORDS = new Set(["true", "1", "yes", "on", "t", "y"]);
const FALSE_WORDS = new Set(["false", "0", "no", "off", "f", "n"]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface NumberBounds {
  ge?: number;
  le?: number;
}

export class Validator {
  private readonly issues: RawValidationIssue[] = [];

  private issue<T>(placeholder: T, type: string, loc: Location, msg: string, input: unknown, ctx?: Record<string, unknown>): T {
    this.issues.push(ctx === undefined ? { type, loc, msg, input } : { type, loc, msg, input, ctx });
    return placeholder;
  }

  private bounded(value: number, loc: Location, input: unknown, { ge, le }: NumberBounds): number {
    if (ge !== undefined && value < ge) return this.issue(0, "greater_than_equal", loc, `Input should be greater than or equal to ${ge}`, input, { ge });
    if (le !== undefined && value > le) return this.issue(0, "less_than_equal", loc, `Input should be less than or equal to ${le}`, input, { le });
    return value;
  }

  readonly integer = (input: unknown, loc: Location, bounds: NumberBounds = {}): number => {
    if (typeof input === "number" && Number.isInteger(input)) return this.bounded(input, loc, input, bounds);
    if (typeof input === "number") return this.issue(0, "int_from_float", loc, "Input should be a valid integer, got a number with a fractional part", input);
    if (typeof input === "string") {
      return /^\s*[+-]?\d+\s*$/.test(input)
        ? this.bounded(Number(input), loc, input, bounds)
        : this.issue(0, "int_parsing", loc, "Input should be a valid integer, unable to parse string as an integer", input);
    }
    return this.issue(0, "int_type", loc, "Input should be a valid integer", input);
  };

  readonly number = (input: unknown, loc: Location, bounds: NumberBounds = {}): number => {
    if (typeof input === "number") return this.bounded(input, loc, input, bounds);
    if (typeof input === "string") {
      const value = input.trim() === "" ? Number.NaN : Number(input);
      return Number.isNaN(value)
        ? this.issue(0, "float_parsing", loc, "Input should be a valid number, unable to parse string as a number", input)
        : this.bounded(value, loc, input, bounds);
    }
    return this.issue(0, "float_type", loc, "Input should be a valid number", input);
  };

  readonly boolean = (input: unknown, loc: Location): boolean => {
    if (typeof input === "boolean") return input;
    if (input === 0 || input === 1) return input === 1;
    if (typeof input === "string") {
      const word = input.trim().toLowerCase();
      if (TRUE_WORDS.has(word)) return true;
      if (FALSE_WORDS.has(word)) return false;
      return this.issue(false, "bool_parsing", loc, "Input should be a valid boolean, unable to interpret input", input);
    }
    return this.issue(false, "bool_type", loc, "Input should be a valid boolean", input);
  };

  readonly string = (input: unknown, loc: Location): string =>
    typeof input === "string" ? input : this.issue("", "string_type", loc, "Input should be a valid string", input);

  readonly list = (input: unknown, loc: Location): unknown[] =>
    Array.isArray(input) ? input : this.issue([], "list_type", loc, "Input should be a valid list", input);

  readonly stringList = (input: unknown, loc: Location): string[] => this.list(input, loc).map((item, index) => this.string(item, [...loc, index]));

  /** A nested model; null (with the reason recorded) when the value is not an object. */
  readonly object = (input: unknown, loc: Location): JsonObject | null =>
    isObject(input) ? input : this.issue(null, "model_attributes_type", loc, "Input should be a valid dictionary or object to extract fields from", input);

  /** A string query parameter with Pydantic's `min_length`. */
  minLength(input: string, loc: Location, minLength: number): string {
    if (input.length >= minLength) return input;
    const unit = minLength === 1 ? "character" : "characters";
    return this.issue(input, "string_too_short", loc, `String should have at least ${minLength} ${unit}`, input, { min_length: minLength });
  }

  /** The JSON object a body model is read from; null (with the reason recorded) when there is none. */
  async body(request: Request): Promise<JsonObject | null> {
    const text = await request.text();
    if (text.trim() === "") return this.issue(null, "missing", ["body"], "Field required", null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // The real detail says where the JSON broke; the position is not worth modelling.
      return this.issue(null, "json_invalid", ["body", 0], "JSON decode error", {}, { error: "Expecting value" });
    }
    return this.object(parsed, ["body"]);
  }

  /**
   * A required field of a model at `at` (the body itself unless nested). A null model was already
   * reported by whatever read it.
   */
  required<T>(model: JsonObject | null, field: string, read: Reader<T>, placeholder: T, at: Location = ["body"]): T {
    if (model === null) return placeholder;
    if (!(field in model)) return this.issue(placeholder, "missing", [...at, field], "Field required", model);
    return read(model[field], [...at, field]);
  }

  /** An `Optional[T] = None` field: absent and null both mean "not given". */
  optional<T>(model: JsonObject | null, field: string, read: Reader<T>, at: Location = ["body"]): T | null {
    const input = model?.[field];
    return input === undefined || input === null ? null : read(input, [...at, field]);
  }

  /** A `T = default` field (not `Optional`): absent gives `fallback`; null is as invalid as any other wrong type. */
  defaulted<T>(model: JsonObject | null, field: string, read: Reader<T>, fallback: T, at: Location = ["body"]): T {
    if (model === null || !(field in model)) return fallback;
    return read(model[field], [...at, field]);
  }

  /** Throws everything recorded as one 422. */
  done(): void {
    if (this.issues.length > 0) throw new BackendError(422, this.issues);
  }
}

/** A query parameter's raw value, or null when it is absent. */
export function query(request: Request, name: string): string | null {
  return new URL(request.url).searchParams.get(name);
}
