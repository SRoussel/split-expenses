import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
// Bundled with the app: the security policy only allows fonts from our own server.
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
