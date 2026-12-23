import { CircleAlert, CircleCheck, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { dismiss, useStore } from "~/lib/store";

export function Toasts() {
  const toasts = useStore((state) => state.toasts);
  return (
    <div className="toasts" role="status">
      <AnimatePresence mode="popLayout">
        {toasts.map(({ id, text, kind, action }) => (
          <motion.div
            key={id}
            // Without its size, which would squeeze the letters.
            layout="position"
            className="toast"
            data-kind={kind}
            initial={{ opacity: 0, y: 30, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
          >
            {kind === "success" ? <CircleCheck aria-hidden="true" /> : null}
            {kind === "error" ? <CircleAlert aria-hidden="true" /> : null}
            <span className="selectable">{text}</span>
            {action ? (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  action.run();
                  dismiss(id);
                }}
              >
                {action.label}
              </button>
            ) : null}
            <button
              type="button"
              className="toast-close"
              aria-label="Dismiss"
              onClick={() => dismiss(id)}
            >
              <X />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
