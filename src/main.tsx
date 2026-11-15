import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NotifyView } from "./components/NotifyView";
import { TooltipProvider } from "./components/ui/tooltip";
import { initSplash } from "./lib/splash";
import "./index.css";

const notifyView = new URLSearchParams(location.search).get("view") === "notify";
if (notifyView) document.getElementById("splash")?.remove();
else initSplash();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <TooltipProvider>{notifyView ? <NotifyView /> : <App />}</TooltipProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
