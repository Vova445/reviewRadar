import { describe, expect, it } from "vitest";
import { calculateReputationScore, REPUTATION_FORMULA_VERSION } from "./weekly-reports";

describe("Reputation Score v1",()=>{
  it("applies the documented weights deterministically",()=>{
    const result=calculateReputationScore({reviews:4,rating:4,positive:3,negative:1,replied:2},{reviews:3,rating:3.5,positive:2,negative:1,replied:1});
    expect(result.score).toBe(70.1);expect(result.components.rating.weight).toBe(0.4);expect(result.components.sentiment.value).toBe(75);expect(result.components.responseRate.value).toBe(50);expect(result.components.trend.value).toBe(62.5);expect(REPUTATION_FORMULA_VERSION).toBe("reputation-v1");
  });
});
