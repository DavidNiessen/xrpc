import "@fontsource-variable/anybody/standard.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@xrpc/tokens/tokens.css";
import "@xrpc/preview/preview.css";
import "./styles/base.css";
import { type ReactNode, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { call } from "./lib/backend";
import { load } from "./lib/store";
import { startTheme } from "./lib/theme";
import { Broken } from "./shell/Broken";

startTheme();
await load();

/** The window stays hidden until there is something to see. */
function Ready({ children }: { children: ReactNode }) {
  useEffect(() => {
    // A hidden window draws no frames and asks for no fonts, so neither can be waited for.
    const fonts = ["Anybody Variable", "Geist Variable"].map((name) =>
      document.fonts.load(`1em "${name}"`),
    );
    const late = new Promise((resolve) => setTimeout(resolve, 400));
    void Promise.race([Promise.allSettled(fonts), late]).then(() => call("ready", {}));
  }, []);
  return children;
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Ready>
      <Broken>
        <App />
      </Broken>
    </Ready>
  </StrictMode>,
);
