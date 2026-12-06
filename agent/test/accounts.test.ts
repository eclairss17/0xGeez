import { describe, it, expect } from "vitest";
import { loadRoles, resolveRole, roleAddresses } from "../src/accounts.js";

// pk=1 and pk=2 (well-known test keys); addresses are deterministic.
const K1 = "0x0000000000000000000000000000000000000000000000000000000000000001";
const K2 = "0x0000000000000000000000000000000000000000000000000000000000000002";

describe("accounts role loader", () => {
  it("loads only the roles present in env, deriving the address when not given", () => {
    const map = loadRoles({ OPERATOR_KEY: K1, MERCHANT_KEY: K2 });
    expect(map.has("OPERATOR")).toBe(true);
    expect(map.has("MERCHANT")).toBe(true);
    expect(map.has("AGENT_2")).toBe(false);
    expect(map.get("OPERATOR")!.address).toBe("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf"); // vm.addr(1)
  });

  it("exposes addresses only — no key field on the account object", () => {
    const map = loadRoles({ OPERATOR_KEY: K1 });
    const acct = map.get("OPERATOR")!;
    expect(Object.keys(acct).sort()).toEqual(["address", "role", "wallet"]);
    expect(JSON.stringify(roleAddresses(map))).not.toContain(K1.slice(2)); // key never in the address map
  });

  it("falls back: a missing agent role resolves to OPERATOR, a missing merchant to MERCHANT", () => {
    const map = loadRoles({ OPERATOR_KEY: K1, MERCHANT_KEY: K2 });
    expect(resolveRole(map, "AGENT_3", "OPERATOR")!.role).toBe("OPERATOR");
    expect(resolveRole(map, "MERCHANT_2", "MERCHANT")!.role).toBe("MERCHANT");
  });

  it("builds a usable signing wallet from the closure key", () => {
    const map = loadRoles({ OPERATOR_KEY: K1 });
    expect(map.get("OPERATOR")!.wallet().address).toBe("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf");
  });
});
