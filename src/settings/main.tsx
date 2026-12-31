import { ErrorBoundary } from "../shared/ErrorBoundary";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import SettingsApp from "./SettingsApp";
import "../shared/styles.css";
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <ErrorBoundary>
      <MemoryRouter>
        <SettingsApp />
      </MemoryRouter>
    </ErrorBoundary>
  </StrictMode>,
);
