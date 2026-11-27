import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { ConfirmHost } from "./ui.tsx";

createRoot(document.getElementById("root")!).render(<StrictMode><App /><ConfirmHost /></StrictMode>);
