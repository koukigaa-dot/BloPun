import "./style.css";
import { GameApp } from "./game/GameApp";

const container = document.getElementById("canvas-container");
if (!container) {
  throw new Error("Missing #canvas-container");
}

// Prevent mobile context menu on long press during boxing charges
container.addEventListener("contextmenu", (ev) => ev.preventDefault());

new GameApp(container);
