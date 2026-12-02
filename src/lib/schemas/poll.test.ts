import { describe, expect, it } from "vitest";
import {
  createPollSchema,
  OPTIONS_MAX,
  OPTION_LABEL_MAX,
  QUESTION_MAX,
} from "@/lib/schemas/poll";

const labels = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ label: `Answer ${i + 1}` }));

const valid = {
  question: "Where should we eat on Friday?",
  options: labels(2),
};

describe("createPollSchema", () => {
  it("accepts the smallest valid poll and applies the defaults", () => {
    const parsed = createPollSchema.parse(valid);
    expect(parsed.allowMultiple).toBe(false);
    // Hidden by default, so a first vote is not anchored by the running tally.
    expect(parsed.showResultsBeforeVote).toBe(false);
    expect(parsed.closesAt).toBeUndefined();
  });

  it("trims before measuring, so whitespace is not content", () => {
    const parsed = createPollSchema.parse({
      ...valid,
      question: "  Lunch?  ",
      options: [{ label: "  Tacos  " }, { label: "Noodles" }],
    });
    expect(parsed.question).toBe("Lunch?");
    expect(parsed.options[0].label).toBe("Tacos");

    // The point of trimming first: this would pass a bare `min(1)`.
    expect(
      createPollSchema.safeParse({ ...valid, question: "   " }).success,
    ).toBe(false);
  });

  it("holds the option-count rules at both ends", () => {
    expect(
      createPollSchema.safeParse({ ...valid, options: labels(1) }).success,
    ).toBe(false);
    expect(
      createPollSchema.safeParse({ ...valid, options: labels(OPTIONS_MAX) })
        .success,
    ).toBe(true);
    expect(
      createPollSchema.safeParse({ ...valid, options: labels(OPTIONS_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it("holds the length limits at the boundary", () => {
    const at = (n: number) => "x".repeat(n);
    expect(
      createPollSchema.safeParse({ ...valid, question: at(QUESTION_MAX) })
        .success,
    ).toBe(true);
    expect(
      createPollSchema.safeParse({ ...valid, question: at(QUESTION_MAX + 1) })
        .success,
    ).toBe(false);
    expect(
      createPollSchema.safeParse({
        ...valid,
        options: [{ label: at(OPTION_LABEL_MAX + 1) }, { label: "ok" }],
      }).success,
    ).toBe(false);
  });

  it("rejects an empty answer among filled ones", () => {
    const result = createPollSchema.safeParse({
      ...valid,
      options: [{ label: "Tacos" }, { label: "   " }],
    });
    expect(result.success).toBe(false);
  });

  it("treats an untouched date input as no closing time", () => {
    // What a `datetime-local` submits when nobody touched it.
    expect(
      createPollSchema.parse({ ...valid, closesAt: "" }).closesAt,
    ).toBeUndefined();
    expect(
      createPollSchema.parse({ ...valid, closesAt: null }).closesAt,
    ).toBeUndefined();
  });

  it("accepts a future closing time and rejects a past one", () => {
    const hourAhead = new Date(Date.now() + 60 * 60 * 1000);
    expect(
      createPollSchema.parse({ ...valid, closesAt: hourAhead }).closesAt,
    ).toEqual(hourAhead);

    // A poll born closed has no screen behind it.
    expect(
      createPollSchema.safeParse({
        ...valid,
        closesAt: new Date(Date.now() - 1000),
      }).success,
    ).toBe(false);
  });

  it("accepts a date as the string the form actually submits", () => {
    const parsed = createPollSchema.parse({
      ...valid,
      closesAt: "2099-01-01T12:00",
    });
    expect(parsed.closesAt).toBeInstanceOf(Date);
    expect(parsed.closesAt?.getFullYear()).toBe(2099);
  });
});

describe("createPollSchema — answers that read the same", () => {
  const withOptions = (...labels: string[]) => ({
    question: "Where should we eat?",
    options: labels.map((label) => ({ label })),
  });

  it("rejects a duplicate, case- and whitespace-insensitively", () => {
    for (const pair of [
      ["Tacos", "Tacos"],
      ["Tacos", "tacos"],
      ["Tacos", "  TACOS  "],
    ]) {
      const result = createPollSchema.safeParse(withOptions(...pair));
      expect(result.success).toBe(false);
    }
  });

  it("blames the later row, which is the one the person just typed", () => {
    const result = createPollSchema.safeParse(
      withOptions("Tacos", "Noodles", "tacos"),
    );
    expect(result.success).toBe(false);
    if (result.success) return;
    const paths = result.error.issues.map((issue) => issue.path.join("."));
    expect(paths).toContain("options.2.label");
    expect(paths).not.toContain("options.0.label");
  });

  it("quotes back what they just typed, not the row above", () => {
    const result = createPollSchema.safeParse(withOptions("Tacos", "tacos"));
    if (result.success) throw new Error("expected a failure");
    /*
     * "tacos", the text in the offending row — matching the prototype. Quoting
     * the earlier "Tacos" would name a different string from the one in front
     * of them.
     */
    expect(result.error.issues[0].message).toBe(
      "“tacos” is already an answer.",
    );
  });

  it("does not treat two empty rows as duplicates of each other", () => {
    const result = createPollSchema.safeParse(withOptions("", ""));
    if (result.success) throw new Error("expected a failure");
    // Empty rows fail for being empty, not for matching.
    const messages = result.error.issues.map((issue) => issue.message);
    expect(messages.some((m) => m.includes("already an answer"))).toBe(false);
  });

  it("still accepts answers that merely resemble each other", () => {
    expect(
      createPollSchema.safeParse(withOptions("Tacos", "Taco")).success,
    ).toBe(true);
  });
});
