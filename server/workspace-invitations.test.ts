import { describe, expect, it } from "vitest";
import { invitationDigest, newInvitationToken } from "./workspace-invitations";

describe("workspace invitation tokens", () => {
  it("generates high entropy tokens and stores only a one-way digest", async () => {
    const token = newInvitationToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(await invitationDigest(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(await invitationDigest(token)).not.toBe(token);
    expect(await invitationDigest(token)).toBe(await invitationDigest(token));
  });
});
