import type { Prompt } from "./approval.ts";

let timer: number | undefined;

export function renderApproval(prompt: Prompt | undefined, respond: (id: string, action: "allow" | "deny") => void) {
  const section = document.querySelector<HTMLElement>("#approval")!;
  if (prompt && section.dataset.prompt === prompt.id) return;
  const operation = document.querySelector("#operation")!;
  const remaining = document.querySelector("#remaining")!;
  const allow = document.querySelector<HTMLButtonElement>("#allow")!;
  const deny = document.querySelector<HTMLButtonElement>("#deny")!;
  window.clearInterval(timer);
  section.hidden = !prompt;
  operation.textContent = "";
  allow.onclick = deny.onclick = null;
  if (!prompt) {
    delete section.dataset.prompt;
    return;
  }
  section.dataset.prompt = prompt.id;
  const op = prompt.operation;
  operation.textContent = op.tool === "search_bookmarks" ? `Search for "${op.query}" (up to ${op.limit} links).`
    : op.tool === "list_bookmarks" ? `List up to ${op.limit} links.`
    : `Return the previously selected link (${op.id}).`;
  const tick = () => {
    const seconds = Math.ceil((prompt.expiresAt - Date.now()) / 1000);
    remaining.textContent = seconds > 0 ? `Expires in ${seconds}s` : "Request expired";
    if (seconds <= 0) {
      allow.disabled = deny.disabled = true;
      window.clearInterval(timer);
    }
  };
  allow.disabled = deny.disabled = false;
  timer = window.setInterval(tick, 250);
  tick();
  const decide = (action: "allow" | "deny") => {
    allow.disabled = deny.disabled = true;
    respond(prompt.id, action);
  };
  allow.onclick = () => decide("allow");
  deny.onclick = () => decide("deny");
  deny.focus();
}
