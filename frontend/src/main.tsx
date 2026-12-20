import {Workspace} from "./ui/Workspace";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import {AuthGate,installAuthBoundary} from "./AuthGate";
import { App } from "./App";
import { BootstrapGate } from "./BootstrapGate";
import { applyTheme, readTheme } from "./ui/theme";
import "./ui/tokens.css";
import "./styles.css";
import "./ui/foundation.css";
import "./ui/workspace.css";
import "./ui/green.css";
import "./ui/desktop.css";
applyTheme(readTheme());
installAuthBoundary();
const router = createBrowserRouter([{path:"*",element:<AuthGate><BootstrapGate><Workspace><App /></Workspace></BootstrapGate></AuthGate>}]);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
