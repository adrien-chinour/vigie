// Adds to each piece of code a button that copies it. Without JavaScript, the text is still there to select.
for (const pre of document.querySelectorAll("main pre")) {
  const box = document.createElement("div");
  box.className = "code";
  pre.replaceWith(box);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Copier";
  // Announces "Copié" to a screen reader.
  button.setAttribute("aria-live", "polite");
  box.append(pre, button);
  let timer = 0;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent.trimEnd());
      button.textContent = "Copié";
    } catch {
      button.textContent = "Copie refusée";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (button.textContent = "Copier"), 2000);
  });
}
