"use client";

/*
 * Make a poll. The one form in the app.
 *
 * It validates against the same schema the Server Action re-validates with, so
 * the two cannot drift. This copy is the convenience; the action's is the
 * enforcement — an action has no URL anyone wrote but is still reachable.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import {
  Controller,
  useFieldArray,
  useForm,
  type FieldPath,
  type UseFormRegisterReturn,
} from "react-hook-form";
import {
  OptionInputList,
  type OptionRow,
} from "@/components/option-input-list";
import { ClosesAtField } from "@/components/closes-at-field";
import { createPoll } from "@/lib/actions/poll";
import { rememberCreatorToken } from "@/lib/creator";
import {
  createPollSchema,
  QUESTION_MAX,
  type CreatePollValues,
} from "@/lib/schemas/poll";

/** Two empty rows, because two is the minimum a poll can have. */
const emptyRows = (): { label: string }[] => [{ label: "" }, { label: "" }];

/*
 * The server's `fieldErrors` keys that have an input on screen to attach to.
 * The two that do not are `_`, which `invalid()` produces for an issue with an
 * empty path, and a bare `options`, which is the array's own min/max rule. Both
 * used to be handed to `setError` and then rendered nowhere, so the form sat
 * there looking frozen with the message in React state and no element showing
 * it. Anything unmatched goes to the form-level line instead.
 */
const RENDERED_FIELD =
  /^(question|closesAt|allowMultiple|showResultsBeforeVote|options\.\d+\.label)$/;

const GENERIC_FAILURE = "That didn’t send. Try again.";

export const PollForm = () => {
  const router = useRouter();
  const moreId = useId();
  const [showMore, setShowMore] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<CreatePollValues>({
    resolver: zodResolver(createPollSchema),
    /*
     * Validate on blur rather than on every keystroke. The design marks a field
     * once someone has left it, which is the difference between help and being
     * told off mid-word.
     */
    mode: "onBlur",
    defaultValues: {
      question: "",
      options: emptyRows(),
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: "",
    },
  });

  const { fields, append, remove, move } = useFieldArray({
    control,
    name: "options",
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);

    /*
     * CAUGHT, NOT LEFT TO REJECT. A Server Action returns `ActionResult` for
     * everything it decided, but a transport failure — offline, a 500, a deploy
     * mid-flight — rejects instead. `handleSubmit` rethrows whatever this
     * callback throws (react-hook-form `_executeSchema`'s caller: it records
     * `onValidFailed` and rethrows after resetting state), so the rejection
     * escaped as an unhandled promise: the button came back to "Make the poll"
     * and nothing told anyone why. This is also the only path that can reach
     * the generic message below.
     */
    let result;
    try {
      result = await createPoll(values);
    } catch {
      setSubmitError(GENERIC_FAILURE);
      return;
    }

    if (!result.ok) {
      /*
       * The reachable case is not a tampering client, it is the clock: a close
       * time a second or two out passes here and fails on the server moments
       * later. So the server's field errors are put back onto the fields, and
       * the settings section is forced open if the fault is inside it — an
       * error nobody can see is an error nobody can fix.
       */
      const fieldErrors =
        result.error === "invalid" ? result.fieldErrors : undefined;
      if (fieldErrors !== undefined) {
        /*
         * `FieldPath`, not `keyof CreatePollValues`. The keys are dotted paths
         * like `options.1.label`, which is not a key of that type at all — the
         * old cast typechecked only because it asserted something false, and it
         * hid the two keys below that have nowhere to go.
         */
        const homeless: string[] = [];
        for (const [path, messages] of Object.entries(fieldErrors)) {
          const message = messages[0];
          if (message === undefined) continue;
          if (!RENDERED_FIELD.test(path)) {
            homeless.push(message);
            continue;
          }
          setError(path as FieldPath<CreatePollValues>, { message });
          if (path === "closesAt") setShowMore(true);
        }
        if (homeless.length > 0) setSubmitError(homeless[0] ?? GENERIC_FAILURE);
        return;
      }
      setSubmitError(GENERIC_FAILURE);
      return;
    }

    /*
     * The token goes to localStorage and NOWHERE ELSE. It is in this response
     * because only the browser can write that store, and this is the one and
     * only time it crosses — rendering it would put the key to deleting the
     * poll into page source.
     */
    rememberCreatorToken(result.data.slug, result.data.creatorToken);

    /*
     * `router.push`, not a server-side redirect. A `redirect()` inside the
     * action would discard the response, and the token with it, leaving a poll
     * nobody can manage.
     */
    router.push(`/p/${result.data.slug}`);
  });

  const rows: OptionRow[] = fields.map((field) => ({ id: field.id }));

  /*
   * RE-CHECKS THE OTHER MARKED ROWS AFTER A BLUR. A duplicate answer is a fault
   * between two rows, and the issue is attached to the later one — so fixing the
   * EARLIER row clears the fault while leaving the later row red.
   *
   * That is react-hook-form's design, not a bug in the schema: with a resolver
   * it runs the whole schema on blur but then looks up only the blurred field's
   * name and discards every other error the run produced, so a row nobody
   * touched never hears that it is fine now.
   *
   * `trigger` on exactly the rows that CURRENTLY hold an error re-validates
   * them and writes the result back, clearing the stale one. Triggering the
   * whole array instead would mark every empty row the moment the first one
   * blurs, which is the telling-off that `mode: "onBlur"` exists to avoid.
   */
  const registerLabel = (index: number): UseFormRegisterReturn => {
    const field = register(`options.${index}.label`);
    return {
      ...field,
      onBlur: async (event) => {
        await field.onBlur(event);
        const marked = Object.keys(errors.options ?? {})
          .map(Number)
          .filter((other) => other !== index);
        if (marked.length === 0) return;
        await trigger(
          marked.map(
            (other) => `options.${other}.label` as FieldPath<CreatePollValues>,
          ),
        );
      },
    };
  };

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-5 rounded-card bg-card p-5 text-card-ink shadow-card"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="f-question" className="text-sm">
          Your question
        </label>
        <input
          id="f-question"
          type="text"
          maxLength={QUESTION_MAX}
          autoComplete="off"
          placeholder="Where should we eat on Friday?"
          aria-describedby="question-help"
          aria-invalid={errors.question !== undefined}
          className="min-h-11 rounded-control border border-card-rule px-3 py-2"
          {...register("question")}
        />
        <p
          id="question-help"
          aria-live="polite"
          className={`min-h-4 text-xs ${errors.question ? "text-error" : "text-card-muted"}`}
        >
          {errors.question?.message ?? ""}
        </p>
      </div>

      <OptionInputList
        rows={rows}
        errors={errors}
        registerLabel={registerLabel}
        onAdd={() => append({ label: "" })}
        onRemove={remove}
        onMove={move}
      />

      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => setShowMore((open) => !open)}
          aria-expanded={showMore}
          aria-controls={moreId}
          className="inline-flex min-h-11 items-center self-start text-sm text-card-muted underline hover:text-card-ink"
        >
          {showMore ? "Fewer settings" : "More settings"}
        </button>

        {/*
          Hidden rather than unmounted, so `aria-controls` always points at
          something and a server-rendered error inside it is in the document
          before anyone opens it.
        */}
        <div id={moreId} hidden={!showMore} className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("allowMultiple")} />
            <span>Let people pick more than one</span>
          </label>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("showResultsBeforeVote")} />
            <span>Show the results before people vote</span>
          </label>

          <div className="flex flex-col gap-1">
            <label htmlFor="f-closes" className="text-sm">
              Close voting at{" "}
              <span className="text-card-muted">(optional)</span>
            </label>
            {/*
              A `Controller` rather than `register`, because the calendar is not
              a native input and has no event to spread. The VALUE is still the
              `datetime-local` string the schema already takes, so nothing about
              validation changes — see `closes-at-field.tsx`.
            */}
            <Controller
              control={control}
              name="closesAt"
              render={({ field }) => (
                <ClosesAtField
                  id="f-closes"
                  describedBy="closes-help"
                  invalid={errors.closesAt !== undefined}
                  value={typeof field.value === "string" ? field.value : ""}
                  onChange={field.onChange}
                />
              )}
            />
            <p
              id="closes-help"
              aria-live="polite"
              className={`min-h-4 text-xs ${errors.closesAt ? "text-error" : "text-card-muted"}`}
            >
              {errors.closesAt?.message ??
                "Leave it empty to close it yourself."}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="submit"
          disabled={isSubmitting}
          className="min-h-11 self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2 disabled:opacity-60"
        >
          {isSubmitting ? "Making the poll…" : "Make the poll"}
        </button>

        <p
          role="status"
          aria-live="polite"
          className="min-h-4 text-xs text-error"
        >
          {submitError ?? ""}
        </p>

        <p className="text-xs text-card-muted">
          This browser keeps the key to manage it.
        </p>
      </div>
    </form>
  );
};
