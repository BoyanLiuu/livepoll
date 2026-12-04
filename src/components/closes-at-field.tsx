"use client";

/*
 * "Close voting at" — a calendar and a time, replacing `<input
 * type="datetime-local">`.
 *
 * WHY THE VALUE IS STILL A `datetime-local` STRING. The schema takes
 * `YYYY-MM-DDTHH:mm` and runs it through `z.coerce.date()`, with a `refine`
 * that rejects a time in the past. Emitting anything else here would mean
 * touching validation that is already correct and already tested — so this
 * changes the CONTROL and nothing behind it. A `Date` would also have been
 * wrong in a subtler way: `datetime-local` is local time, and the string
 * carries no offset, which is exactly what both the old input and the schema
 * assume.
 *
 * WHAT A NATIVE INPUT WAS DOING BETTER, since this is a trade and not a pure
 * win: `type="datetime-local"` is one control, keyboard-complete, and on a
 * phone it opens the platform picker everyone already knows. This is two
 * controls in a popover. Kept from the native version on purpose: the field is
 * optional and says so, the hint line is the same element with the same id, and
 * `aria-invalid` still lands on the trigger so the global invalid-field styling
 * applies.
 */

import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/** The default time when a date is chosen and no time has been set. */
const DEFAULT_TIME = "17:00";

/** Local date parts, never UTC — see the header on why this stays local. */
const toDateString = (date: Date): string =>
  [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

/** Splits `YYYY-MM-DDTHH:mm` back into its two controls. */
const parts = (value: string): { date: string; time: string } => {
  const [date = "", time = ""] = value.split("T");
  return { date, time };
};

const fromDateString = (date: string): Date | undefined => {
  if (date === "") return undefined;
  /*
   * `T00:00` appended deliberately. `new Date("2026-12-25")` is parsed as UTC
   * MIDNIGHT by spec, so west of Greenwich the calendar would highlight the
   * day before the one the voter picked.
   */
  const parsed = new Date(`${date}T00:00`);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

/** What the trigger reads when something is chosen. */
const label = (value: string): string => {
  const { date, time } = parts(value);
  const parsed = fromDateString(date);
  if (parsed === undefined) return "Pick a date and time";

  return `${parsed.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}, ${time}`;
};

export const ClosesAtField = ({
  value,
  onChange,
  invalid,
  describedBy,
  id,
}: {
  value: string;
  onChange: (next: string) => void;
  invalid: boolean;
  describedBy: string;
  id: string;
}) => {
  const [open, setOpen] = useState(false);
  const { date } = parts(value);

  /*
   * THE TIME IS HELD LOCALLY, and the first version did not do that — it read
   * the time back out of the form value, which is empty until a date exists. So
   * setting 09:30 and THEN picking a day silently produced 17:00: the typed
   * time had nowhere to live, and the date handler substituted the default.
   * Measured on the deployment before this fix.
   *
   * Seeded from the value so an edit of an existing choice starts where it left
   * off, then owned here. Changing it with no date set is remembered rather
   * than discarded, which is the whole point.
   */
  const [time, setTime] = useState(() => parts(value).time || DEFAULT_TIME);

  /** The one place the two controls become the string the schema takes. */
  const commit = (nextDate: string, nextTime: string) => {
    onChange(nextDate === "" ? "" : `${nextDate}T${nextTime}`);
  };

  const pickDate = (next: Date | undefined) => {
    /*
     * DOES NOT CLOSE ON PICKING A DAY, which the first version did. Closing put
     * the time input behind a second visit to the popover — and since the time
     * was also being discarded, setting one at all took knowing to reopen. Left
     * open, both controls are in front of the person while they decide; Escape
     * and a click outside still close it.
     */
    commit(next === undefined ? "" : toDateString(next), time);
  };

  const pickTime = (next: string) => {
    const resolved = next === "" ? DEFAULT_TIME : next;
    setTime(resolved);
    commit(date, resolved);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          id={id}
          type="button"
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className={`flex min-h-11 items-center gap-2 rounded-control border border-card-rule px-3 py-2 text-left text-card-ink hover:bg-card-2 ${
            date === "" ? "text-card-muted" : ""
          }`}
        >
          <CalendarIcon className="size-4 shrink-0" aria-hidden="true" />
          {label(value)}
        </PopoverTrigger>

        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            autoFocus
            selected={fromDateString(date)}
            onSelect={pickDate}
            /*
             * A past day cannot be a closing time — the schema refuses one, so
             * offering it would be offering an error. Today stays selectable,
             * because a poll closing later today is the commonest case of all.
             */
            disabled={{ before: new Date(new Date().setHours(0, 0, 0, 0)) }}
          />
          <div className="flex items-center gap-2 border-t border-card-rule p-3">
            <label htmlFor={`${id}-time`} className="text-sm text-card-ink">
              Time
            </label>
            <input
              id={`${id}-time`}
              type="time"
              value={time}
              onChange={(event) => pickTime(event.target.value)}
              className="min-h-9 rounded-control border border-card-rule px-2 py-1 text-card-ink"
            />
          </div>
        </PopoverContent>
      </Popover>

      {/*
        Only once there is something to clear. An always-present Clear beside an
        empty optional field is a control that does nothing most of the time,
        and the field already says "(optional)".
      */}
      {date !== "" && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="min-h-11 rounded-pill px-3 text-sm text-card-muted underline hover:text-card-ink"
        >
          Clear
        </button>
      )}
    </div>
  );
};
