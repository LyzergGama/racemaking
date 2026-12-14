import { describe, expect, it } from "vitest";
import messages from "../../../messages/id.json";
import { mapJoinError } from "./errors";

const e = (code: string | undefined, message: string) => ({ code, message });
const resolve = (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], messages);
describe("mapJoinError", () => {
  it.each([
    [e("42501", "sign in required"), "participation.err.signIn"], [e("P0002", "request not found"), "participation.err.notFound"], [e("23514", "session is full"), "participation.err.full"],
    [e("23514", "session is not accepting join requests"), "participation.err.notOpen"], [e("23514", "session is not accepting approvals"), "participation.err.notOpen"],
    [e("23514", "you are already a participant"), "participation.err.already"], [e("23505", "a join request is already pending"), "participation.err.pending"],
    [e("23514", "your request to join this session was declined"), "participation.err.declined"], [e("23514", "you were removed from this session"), "participation.err.removed"],
    [e("23514", "organizers cannot join their own session"), "participation.err.ownSession"], [e("23514", "too many pending join requests"), "participation.err.tooMany"],
    [e("23514", "session has ended"), "participation.err.ended"], [e("23514", "request is not pending"), "participation.err.notPending"], [e("23514", "only a pending request can be withdrawn"), "participation.err.notPending"],
    [e("23514", "participant is not active"), "participation.err.notActive"], [e("23514", "something else"), "participation.err.rejected"], [e("XX000", "boom"), "auth.generic"], [null, "auth.generic"],
  ])("%j -> %s", (err, key) => expect(mapJoinError(err)).toBe(key));
  it("every key it can return exists in the translations, and no raw server text is returned", () => {
    for (const k of ["signIn", "notFound", "full", "notOpen", "already", "pending", "declined", "removed", "ownSession", "tooMany", "ended", "notPending", "notActive", "rejected"]) expect(typeof resolve(`participation.err.${k}`)).toBe("string");
    expect(mapJoinError(e("23514", "SECRET INTERNAL DETAIL"))).not.toContain("SECRET");
  });
});
