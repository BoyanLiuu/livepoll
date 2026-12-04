"use client";

/*
 * The answer rows: add, remove, and reorder by drag or by keyboard.
 *
 * `dnd-kit` is here for its keyboard sensor, not for the dragging. Reordering
 * that only works with a mouse is reordering that some people cannot do at
 * all, so the keyboard path is part of the capability rather than a courtesy.
 */

import { useId } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useReducedMotion } from "motion/react";
import { GripVertical, Plus, X } from "lucide-react";
import type { FieldErrors, UseFormRegisterReturn } from "react-hook-form";
import { dragTransition } from "@/lib/motion";
import { OPTIONS_MAX, OPTIONS_MIN, OPTION_LABEL_MAX } from "@/lib/schemas/poll";

/* Only the id is needed: the input's value comes from the form, via `registerLabel`. */
export type OptionRow = { id: string };

type Props = {
  rows: OptionRow[];
  errors: FieldErrors | undefined;
  /*
   * The real return type, not `Record<string, unknown>`. This value is spread
   * straight onto an `<input>`, so a looser type lets a change in what
   * `register` hands back compile clean and break in the browser.
   */
  registerLabel: (index: number) => UseFormRegisterReturn;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onMove: (from: number, to: number) => void;
};

/* The design's placeholders: the first two coax, the rest stay quiet. */
const PLACEHOLDERS = ["An answer", "Another answer"];
const placeholderFor = (index: number) => PLACEHOLDERS[index] ?? "";

const Row = ({
  row,
  index,
  total,
  error,
  registerLabel,
  onRemove,
}: {
  row: OptionRow;
  index: number;
  total: number;
  error: string | undefined;
  /*
   * The real return type, not `Record<string, unknown>`. This value is spread
   * straight onto an `<input>`, so a looser type lets a change in what
   * `register` hands back compile clean and break in the browser.
   */
  registerLabel: (index: number) => UseFormRegisterReturn;
  onRemove: (index: number) => void;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id });
  const reduced = useReducedMotion();

  const inputId = `f-answer-${index + 1}`;
  const helpId = `${inputId}-help`;
  /* At the minimum there is nothing to remove without breaking the poll. */
  const removable = total > OPTIONS_MIN;

  return (
    <li
      ref={setNodeRef}
      /*
       * The drag transition is refused under reduced motion. `dnd-kit` applies
       * it as an inline style, so a stylesheet rule cannot override it without
       * `!important` — the refusal has to happen here.
       */
      style={{
        transform: CSS.Transform.toString(transform),
        transition: dragTransition(reduced === true, transition),
      }}
      className={`flex flex-col gap-1 ${isDragging ? "opacity-60" : ""}`}
    >
      <label className="sr-only" htmlFor={inputId}>
        Answer {index + 1}
      </label>

      <div className="flex items-center gap-2">
        <button
          type="button"
          className="inline-grid size-11 cursor-grab touch-none place-items-center text-card-muted hover:text-card-ink"
          /*
           * The handle is a real button so it is tabbable, which is what makes
           * the keyboard sensor reachable at all. The label names the position,
           * because "reorder" alone does not say what moves or from where.
           */
          aria-label={`Reorder answer ${index + 1} of ${total}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden className="size-4" />
        </button>

        <input
          id={inputId}
          type="text"
          maxLength={OPTION_LABEL_MAX}
          autoComplete="off"
          placeholder={placeholderFor(index)}
          aria-describedby={helpId}
          aria-invalid={error !== undefined}
          className="min-h-11 w-full rounded-control border border-card-rule bg-card px-3 py-2 text-card-ink"
          {...registerLabel(index)}
        />

        <button
          type="button"
          onClick={() => onRemove(index)}
          disabled={!removable}
          aria-label={`Remove answer ${index + 1}`}
          className="inline-grid size-11 place-items-center text-card-muted hover:text-card-ink disabled:opacity-40"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>

      {/*
        Always rendered, never toggled in and out. A live region that appears
        with its message is a region the screen reader was not watching when the
        message arrived.
      */}
      <p
        id={helpId}
        aria-live="polite"
        className={`min-h-4 pl-8 text-xs ${error ? "text-error" : "text-card-muted"}`}
      >
        {error ?? ""}
      </p>
    </li>
  );
};

export const OptionInputList = ({
  rows,
  errors,
  registerLabel,
  onAdd,
  onRemove,
  onMove,
}: Props) => {
  /*
   * A STABLE ID FOR `DndContext`, which fixes a hydration mismatch that had
   * been here since dnd-kit arrived at A-phase and only ever showed in dev:
   *
   *   - aria-describedby="DndDescribedBy-1"   (server)
   *   + aria-describedby="DndDescribedBy-0"   (client)
   *
   * Given no `id`, dnd-kit names its screen-reader description element from a
   * MODULE-LEVEL COUNTER. On the server that module is shared across every
   * render the process handles, so the number keeps climbing; in the browser it
   * starts again at zero. The two never agree, and React says it will not patch
   * the difference up — so the attribute that points a screen reader at the
   * drag instructions can be left pointing at an element that does not exist.
   * Dev-only as a WARNING, not dev-only as a defect.
   *
   * `useId` is the fix rather than a hand-written constant because it is stable
   * across server and client by design, and stays unique if a second list is
   * ever rendered on one page — a constant would collide and reintroduce the
   * same broken reference from the other direction.
   */
  const dndId = useId();

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const full = rows.length >= OPTIONS_MAX;

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const from = rows.findIndex((row) => row.id === active.id);
    const to = rows.findIndex((row) => row.id === over.id);
    if (from !== -1 && to !== -1) onMove(from, to);
  };

  const errorFor = (index: number): string | undefined => {
    const options = errors?.options;
    if (!Array.isArray(options)) return undefined;
    const message = options[index]?.label?.message;
    return typeof message === "string" ? message : undefined;
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm text-card-ink">Answers</legend>

      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={rows} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-2">
            {rows.map((row, index) => (
              <Row
                key={row.id}
                row={row}
                index={index}
                total={rows.length}
                error={errorFor(index)}
                registerLabel={registerLabel}
                onRemove={onRemove}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      <div className="flex items-center justify-between gap-3 pl-8">
        <button
          type="button"
          onClick={onAdd}
          disabled={full}
          className="inline-flex min-h-11 items-center gap-1 rounded-pill border border-card-rule px-3 py-1 text-sm text-card-ink hover:bg-card-2 disabled:opacity-40"
        >
          <Plus aria-hidden className="size-3.5" />
          Add an answer
        </button>

        <p className="text-xs text-card-muted">
          {full
            ? `That’s ${OPTIONS_MAX}, the most a poll can have.`
            : `${OPTIONS_MIN} to ${OPTIONS_MAX} answers.`}
        </p>
      </div>
    </fieldset>
  );
};
