import { describe, expect, it } from "vitest";
import { closeLine, whenText } from "@/lib/format";
import { utcTimeText } from "@/lib/tally";

const at = (iso: string) => new Date(iso);

describe("timestamps", () => {
  it("reads in UTC, so a server render and a browser agree", () => {
    /*
     * The reason this is not local time: a mismatch here is a hydration error
     * on every machine outside UTC, and nothing in the page would explain it.
     */
    expect(whenText(at("2026-11-12T09:41:00Z"))).toBe("12 Nov 2026, 09:41 UTC");
  });

  it("pads a day, an hour and a minute below ten", () => {
    expect(whenText(at("2026-01-02T03:04:00Z"))).toBe("2 Jan 2026, 03:04 UTC");
    expect(utcTimeText(at("2026-01-02T03:04:00Z"))).toBe("03:04 UTC");
  });
});

describe("closeLine", () => {
  it("names the moment a poll was closed by hand", () => {
    expect(
      closeLine({
        isOpen: false,
        closesAt: null,
        closedAt: at("2026-11-10T17:00:00Z"),
      }),
    ).toBe("Closed 10 Nov 2026, 17:00 UTC");
  });

  it("falls back to the scheduled time for a poll that closed itself", () => {
    /*
     * An auto-closed poll has no `closedAt` — nothing was there to write one —
     * so the time it was set to reach is the only moment it can report.
     */
    expect(
      closeLine({
        isOpen: false,
        closesAt: at("2026-11-13T12:00:00Z"),
        closedAt: null,
      }),
    ).toBe("Closed 13 Nov 2026, 12:00 UTC");
  });

  it("names a scheduled close while the poll is still open", () => {
    expect(
      closeLine({
        isOpen: true,
        closesAt: at("2026-12-31T12:00:00Z"),
        closedAt: null,
      }),
    ).toBe("Closes 31 Dec 2026, 12:00 UTC");
  });

  it("says who can close it, differently for the two readers", () => {
    const open = { isOpen: true, closesAt: null, closedAt: null };
    expect(closeLine(open)).toBe("Open until its maker closes it");
    expect(closeLine(open, "creator")).toBe("Open until you close it");
  });
});
