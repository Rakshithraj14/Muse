import { describe, expect, it } from "vitest";
import { appendSpeech, joinSpeech, speechErrorMessage } from "./dictation";

const parts = (...texts: string[]) => texts.map((transcript) => ({ transcript }));

describe("joinSpeech", () => {
  it("joins sentences with single spaces", () => {
    expect(joinSpeech(parts("send pricing ", " call on Monday", ""))).toBe("send pricing call on Monday");
  });

  it("does not repeat what Chrome on Android sends again", () => {
    expect(joinSpeech(parts("send", "Send pricing", "send pricing on Monday"))).toBe("send pricing on Monday");
  });

  it("does not mistake a longer word for a repeat", () => {
    expect(joinSpeech(parts("call", "caller asked for samples"))).toBe("call caller asked for samples");
  });
});

it("adds speech after the notes", () => {
  expect(appendSpeech("", "hello")).toBe("hello");
  expect(appendSpeech("Stall 12", "hello")).toBe("Stall 12 hello");
  expect(appendSpeech("Stall 12\n", "hello")).toBe("Stall 12\nhello");
  expect(appendSpeech("Stall 12", "")).toBe("Stall 12");
});

it("stays quiet about silence and explains real problems", () => {
  expect(speechErrorMessage("no-speech")).toBe("");
  expect(speechErrorMessage("not-allowed")).toContain("blocked");
  expect(speechErrorMessage("something-new")).not.toBe("");
});
