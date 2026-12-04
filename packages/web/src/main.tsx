import { render } from "preact";
import { App } from "./App.js";
import "./strategy-layout.css";
import "./battle.css";
import "./styles.css";

const root = document.getElementById("app");
if (root === null) {
  throw new Error("The application root element is missing.");
}

render(<App />, root);
