import { ErrorBoundary } from "../shared/ErrorBoundary";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import RecorderApp from "./RecorderApp";
import "../shared/styles.css";
function syncTheme() {
  try {
    document.documentElement.dataset.theme =
      localStorage.getItem("micmore.theme") === "light" ? "light" : "dark";
  } catch { /* Use the default theme when browser storage is disabled. */ }
}
syncTheme();
window.addEventListener("storage", syncTheme);
document.body.classList.add("recorder-body");
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <ErrorBoundary>
      <RecorderApp />
    </ErrorBoundary>
  </StrictMode>,
);
