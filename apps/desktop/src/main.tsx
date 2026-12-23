import "@fontsource-variable/anybody/standard.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@xrpc/tokens/tokens.css";
import "@xrpc/preview/preview.css";
import "./styles/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { call } from "./lib/backend";
import { load } from "./lib/store";
import { startTheme } from "./lib/theme";

startTheme();
await load();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
// The window stays hidden until there is something to see.
await document.fonts.ready;
requestAnimationFrame(() => void call("ready", {}));
