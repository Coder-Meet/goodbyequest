import { describe, expect, it } from "vitest";
import type { AuthUser } from "@/auth/types";
import { accountLabelOf } from "./identity";

const user = (name: string | null, email: string): AuthUser => ({ id: "u", email, name, avatarUrl: null });

describe("accountLabelOf (SH-09)", () => {
  it.each([
    [user("Ada Lovelace", "ada@uwaterloo.ca"), "ada@uwaterloo.ca"],
    [user(null, " ada@uwaterloo.ca "), "ada@uwaterloo.ca"],
    [user("Ada Lovelace", ""), "Ada Lovelace"],
    [user("   ", "  "), "Your account"],
    [user(null, ""), "Your account"],
  ])("labels %j as %j", (account, label) => {
    expect(accountLabelOf(account)).toBe(label);
  });
});
