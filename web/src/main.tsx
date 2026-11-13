import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "uplot/dist/uPlot.min.css";
import "./styles/global.css";
import { App } from "./App";
import { initTheme } from "./lib/theme";
import { StatusPage } from "./pages/Status";

initTheme();

// On a status group's own domain the server tags index.html with the group
// slug; render only that status page, at every path.
const statusSlug = document.querySelector<HTMLMetaElement>('meta[name="acagent-status"]')?.content;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>{statusSlug ? <StatusPage slug={statusSlug} /> : <App />}</BrowserRouter>
  </StrictMode>,
);
