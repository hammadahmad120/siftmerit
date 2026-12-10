"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { QUIET_BUTTON_CLASSES } from "@/lib/styles";

/**
 * A popup that shows HR something to look through, such as a list, and has
 * one button, "Close". Written once, so every such popup looks and behaves
 * the same. A popup that asks a question before something is done is the
 * other kind, `ConfirmDialog`.
 *
 * It is the browser's own `<dialog>` element, opened as a "modal": the page
 * behind it is dimmed and cannot be clicked, the Tab key stays inside the
 * popup, and Esc closes it. The browser does all of that; no library is
 * needed.
 *
 * `children` is the body. A long body scrolls inside the popup, and the
 * title and "Close" stay in view. `intro` is a sentence under the title.
 */
export function ListDialog(props: {
  open: boolean;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  const { open, title, intro, children, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // The element is opened and closed by its own two functions, not by a
  // class: only `showModal` dims the page behind it and keeps Tab inside.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      // Esc. The browser would close the popup by itself; it is told not to,
      // so that "open" stays in the hands of the page that owns it.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby={titleId}
      className="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-xl border border-brand-navy/15 bg-white p-0 text-brand-navy shadow-xl backdrop:bg-brand-navy/40"
    >
      {/* The layout sits on a box inside: a `<dialog>` that is given a
          layout of its own would show while it is closed. */}
      <div className="flex max-h-[calc(100vh-4rem)] flex-col p-6">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        {intro ? <p className="mt-2 text-sm text-brand-light-navy">{intro}</p> : null}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">{children}</div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={onClose} autoFocus className={QUIET_BUTTON_CLASSES}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
