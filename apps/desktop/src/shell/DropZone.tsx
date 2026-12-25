import { AnimatePresence, motion } from "motion/react";
import { useStore } from "~/lib/store";
import { Mark } from "./Mark";

/** Covers the window while a file hovers over it. */
export function DropZone() {
  const drag = useStore((state) => state.drag);
  return (
    <AnimatePresence>
      {drag ? (
        <motion.div
          className="drop-zone"
          data-kind={drag}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }}>
            <Mark live={drag === "welcome"} />
            <p className="display">{drag === "welcome" ? "Let go" : "Not this one"}</p>
            <p className="muted">
              {drag === "welcome"
                ? "You see what is inside before anything happens."
                : "xrpc takes .xrpcplugin files, and .json files that it saved."}
            </p>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
