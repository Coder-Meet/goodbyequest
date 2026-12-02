import { describe, expect, it } from "vitest";
import { NoJsonBody } from "./client";
import { ApiError } from "./errors";
import { evenIfUnreadable, isUnreadableAnswer, readAgain } from "./unreadable";

describe("a write whose answer cannot be read", () => {
  it("is a contract error on a 2xx JSON answer, and nothing else", () => {
    expect(isUnreadableAnswer(new ApiError({ kind: "contract", status: 200 }))).toBe(true);
    expect(isUnreadableAnswer(new ApiError({ kind: "contract", status: 201 }))).toBe(true);
    expect(isUnreadableAnswer(new ApiError({ kind: "contract" }))).toBe(false);
    expect(isUnreadableAnswer(new ApiError({ kind: "server", status: 500 }))).toBe(false);
    expect(isUnreadableAnswer(new Error("contract"))).toBe(false);
  });

  it("is not a 2xx that held no JSON, which need not have come from the API at all", () => {
    expect(isUnreadableAnswer(new ApiError({ kind: "contract", status: 200, cause: new NoJsonBody() }))).toBe(false);
  });

  it("counts as done: the recovery answers instead, and any other failure stays a failure", async () => {
    const unreadable = new ApiError({ kind: "contract", status: 200 });
    await expect(evenIfUnreadable(Promise.resolve("read"), () => "recovered")).resolves.toBe("read");
    await expect(evenIfUnreadable(Promise.reject(unreadable), (error) => (error === unreadable ? "recovered" : "wrong"))).resolves.toBe("recovered");
    const refused = new ApiError({ kind: "conflict", status: 409 });
    await expect(evenIfUnreadable(Promise.reject(refused), () => "recovered")).rejects.toBe(refused);
  });

  it("reads again, and says null when that read fails too, whatever the reason", async () => {
    await expect(readAgain(() => Promise.resolve(7))).resolves.toBe(7);
    await expect(readAgain(() => Promise.reject(new ApiError({ kind: "contract", status: 200 })))).resolves.toBeNull();
    await expect(readAgain(() => Promise.reject(new ApiError({ kind: "network" })))).resolves.toBeNull();
  });
});
